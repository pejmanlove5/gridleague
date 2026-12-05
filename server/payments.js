import { CATALOG, MAX_SHIELDS } from './catalog.js';
import { tx } from './db.js';
import { PiApiError } from './pi.js';
import { HttpError } from './util.js';

const ID_RE = /^[\w-]{4,100}$/;
const TXID_RE = /^[0-9A-Za-z]{8,128}$/;

/**
 * User-to-app payments, following the Pi flow:
 *   client Pi.createPayment -> onReadyForServerApproval -> approve()  -> user signs in Pi Browser
 *   -> onReadyForServerCompletion(txid) -> complete()  (credit the product, then tell Pi it is done)
 * The server never trusts amounts, users or products sent by the client: everything is re-read from the Pi API.
 */
export function createPayments({ db, pi, game, now }) {
  const st = {
    get: db.prepare('SELECT * FROM payments WHERE payment_id = ?'),
    insert: db.prepare('INSERT OR IGNORE INTO payments (payment_id, uid, product, amount, status, created_at) VALUES (?, ?, ?, ?, ?, ?)'),
    setStatus: db.prepare('UPDATE payments SET status = ?, txid = COALESCE(?, txid), completed_at = ? WHERE payment_id = ?'),
    grantShield: db.prepare('UPDATE users SET shields = MIN(?, shields + 1) WHERE uid = ?'),
    grantHints: db.prepare('UPDATE users SET extra_hints = extra_hints + 5 WHERE uid = ?'),
    grantTheme: db.prepare(`UPDATE users SET theme = ?,
      owned_themes = CASE WHEN owned_themes = '' THEN ? ELSE owned_themes || ',' || ? END WHERE uid = ?`),
    grantSupporter: db.prepare('UPDATE users SET supporter = 1 WHERE uid = ?'),
  };

  async function piCall(fn) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof PiApiError) {
        if (err.status === 404) throw new HttpError(404, 'payment_not_found');
        throw new HttpError(502, 'pi_unavailable');
      }
      throw new HttpError(502, 'pi_unavailable');
    }
  }

  const assertId = (id) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new HttpError(400, 'bad_payment_id');
  };

  /** Checks an authoritative payment object from Pi against our catalog and returns the catalog item. */
  function validate(uid, pay) {
    if (!pay || typeof pay !== 'object') throw new HttpError(502, 'pi_unavailable');
    if (pay.user_uid !== uid) throw new HttpError(403, 'payment_user_mismatch');
    if (pay.direction && pay.direction !== 'user_to_app') throw new HttpError(400, 'bad_direction');
    const item = CATALOG[pay.metadata?.product];
    if (!item) throw new HttpError(400, 'unknown_product');
    if (Math.abs(Number(pay.amount) - item.amount) > 1e-9) throw new HttpError(400, 'amount_mismatch');
    if (pay.status?.cancelled || pay.status?.user_cancelled) throw new HttpError(409, 'payment_cancelled');
    return item;
  }

  function ownsAlready(u, item) {
    if (item.id === 'shield') return u.shields >= MAX_SHIELDS ? 'shield_max' : null;
    if (item.kind === 'theme') return u.owned_themes.split(',').includes(item.theme) ? 'already_owned' : null;
    if (item.id === 'supporter') return u.supporter ? 'already_owned' : null;
    return null;
  }

  function grant(uid, item) {
    if (item.id === 'shield') st.grantShield.run(MAX_SHIELDS, uid);
    else if (item.id === 'hints5') st.grantHints.run(uid);
    else if (item.kind === 'theme') {
      if (!game.getUser(uid).owned_themes.split(',').includes(item.theme)) st.grantTheme.run(item.theme, item.theme, item.theme, uid);
    } else if (item.id === 'supporter') st.grantSupporter.run(uid);
  }

  function remember(paymentId, uid, item) {
    st.insert.run(paymentId, uid, item.id, item.amount, 'approved', now());
    const row = st.get.get(paymentId);
    if (row.uid !== uid) throw new HttpError(403, 'payment_user_mismatch');
    return row;
  }

  async function approve(uid, paymentId) {
    assertId(paymentId);
    const pay = await piCall(() => pi.getPayment(paymentId));
    const item = validate(uid, pay);
    const row = st.get.get(paymentId);
    if (!row) {
      const blocked = ownsAlready(game.getUser(uid), item);
      if (blocked) throw new HttpError(409, blocked);
    }
    const saved = remember(paymentId, uid, item);
    if (saved.status === 'completed' || saved.status === 'credited') return { ok: true, already: true };
    if (!pay.status?.developer_approved) await piCall(() => pi.approve(paymentId));
    return { ok: true };
  }

  async function complete(uid, paymentId, txid) {
    assertId(paymentId);
    if (typeof txid !== 'string' || !TXID_RE.test(txid)) throw new HttpError(400, 'bad_txid');
    const pay = await piCall(() => pi.getPayment(paymentId));
    const item = validate(uid, pay);
    if (!pay.status?.transaction_verified) throw new HttpError(409, 'tx_not_verified');
    if (pay.transaction?.txid && pay.transaction.txid !== txid) throw new HttpError(400, 'txid_mismatch');
    remember(paymentId, uid, item);

    // Credit exactly once, even when two completion calls race or the server restarts halfway.
    tx(db, () => {
      const row = st.get.get(paymentId);
      if (row.status === 'approved') {
        grant(uid, item);
        st.setStatus.run('credited', txid, null, paymentId);
      }
    });
    if (!pay.status.developer_completed) await piCall(() => pi.complete(paymentId, txid));
    st.setStatus.run('completed', txid, now(), paymentId);
    return { ok: true, product: item.id, user: game.publicUser(game.getUser(uid)) };
  }

  function cancel(uid, paymentId) {
    assertId(paymentId);
    const row = st.get.get(paymentId);
    if (row && row.uid === uid && row.status === 'approved') st.setStatus.run('cancelled', null, now(), paymentId);
    return { ok: true };
  }

  /** Called with the payment id Pi hands to onIncompletePaymentFound. */
  async function incomplete(uid, paymentId) {
    assertId(paymentId);
    const pay = await piCall(() => pi.getPayment(paymentId));
    if (pay.user_uid !== uid) throw new HttpError(403, 'payment_user_mismatch');
    const s = pay.status || {};
    if (s.developer_completed) {
      const row = st.get.get(paymentId);
      if (row && row.status !== 'completed') st.setStatus.run('completed', pay.transaction?.txid ?? null, now(), paymentId);
      return { ok: true, state: 'closed' };
    }
    if (s.cancelled || s.user_cancelled) return { ok: true, state: 'closed' };
    if (pay.transaction?.txid && s.transaction_verified) {
      const done = await complete(uid, paymentId, pay.transaction.txid);
      return { ...done, state: 'completed' };
    }
    await piCall(() => pi.cancel(paymentId));
    const row = st.get.get(paymentId);
    if (row && row.status === 'approved') st.setStatus.run('cancelled', null, now(), paymentId);
    return { ok: true, state: 'cancelled' };
  }

  return { approve, complete, cancel, incomplete };
}
