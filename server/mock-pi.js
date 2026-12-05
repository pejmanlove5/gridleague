import { randomBytes } from 'node:crypto';

/**
 * In-process stand-in for the Pi Platform API, used for local development, tests and demo recordings.
 * It mimics the response shapes of GET /me, the payment endpoints and the Notification Center.
 * Mock access tokens look like:  mock.<uid>.<username>   (only accepted when MOCK_PI=1)
 */
export function createMockPi({ now = Date.now, apiKey = 'mock-api-key' } = {}) {
  const payments = new Map();
  const notifications = [];

  const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  const keyOk = (h) => h.authorization === `Key ${apiKey}`;
  const unauthorized = { status: 401, body: { error: 'unauthorized', error_message: 'Invalid or missing credentials' } };
  const notFound = { status: 404, body: { error: 'not_found', error_message: 'Not found' } };
  const bad = (msg) => ({ status: 400, body: { error: 'bad_request', error_message: msg } });

  function parseToken(h) {
    const m = /^Bearer mock\.([A-Za-z0-9_-]{1,40})(?:\.([A-Za-z0-9_.-]{1,40}))?$/.exec(h.authorization || '');
    return m ? { uid: m[1], username: m[2] || null } : null;
  }

  const copy = (p) => JSON.parse(JSON.stringify(p));

  function createPayment({ uid, amount, memo, metadata }) {
    const id = `mockpay_${randomBytes(8).toString('hex')}`;
    const p = {
      identifier: id,
      user_uid: uid,
      amount: Number(amount),
      memo: String(memo || ''),
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      from_address: `GMOCK${randomBytes(8).toString('hex').toUpperCase()}`,
      to_address: 'GMOCKAPPWALLET000000000000',
      direction: 'user_to_app',
      created_at: new Date(now()).toISOString(),
      network: 'Pi Testnet',
      status: {
        developer_approved: false,
        transaction_verified: false,
        developer_completed: false,
        cancelled: false,
        user_cancelled: false,
      },
      transaction: null,
    };
    payments.set(id, p);
    return p;
  }

  /** Core router. `path` is relative to /v2, e.g. "/me". */
  function handle(method, path, rawHeaders, body = {}) {
    const h = lower(rawHeaders);
    let m;

    if (method === 'GET' && path === '/me') {
      const t = parseToken(h);
      if (!t) return unauthorized;
      const out = {
        uid: t.uid,
        credentials: {
          scopes: ['username', 'payments'],
          valid_until: { timestamp: Math.floor(now() / 1000) + 3600, iso8601: new Date(now() + 3_600_000).toISOString() },
        },
      };
      if (t.username) out.username = t.username;
      return { status: 200, body: out };
    }

    if ((m = /^\/payments\/([\w-]+)$/.exec(path)) && method === 'GET') {
      if (!keyOk(h)) return unauthorized;
      const p = payments.get(m[1]);
      return p ? { status: 200, body: copy(p) } : notFound;
    }
    if ((m = /^\/payments\/([\w-]+)\/(approve|complete|cancel)$/.exec(path)) && method === 'POST') {
      if (!keyOk(h)) return unauthorized;
      const p = payments.get(m[1]);
      if (!p) return notFound;
      if (m[2] === 'approve') {
        if (p.status.cancelled || p.status.user_cancelled) return bad('payment already cancelled');
        p.status.developer_approved = true;
      } else if (m[2] === 'complete') {
        if (!p.status.developer_approved || !p.status.transaction_verified) return bad('payment is not ready to complete');
        if (!body.txid || body.txid !== p.transaction?.txid) return bad('txid does not match the transaction');
        p.status.developer_completed = true;
      } else {
        if (p.status.developer_completed) return bad('payment already completed');
        p.status.cancelled = true;
      }
      return { status: 200, body: copy(p) };
    }

    if (method === 'POST' && path === '/in_app_notifications/notify') {
      if (!keyOk(h)) return unauthorized;
      const list = body.notifications;
      if (!Array.isArray(list) || list.length < 1 || list.length > 256) return bad('notifications must hold 1..256 items');
      for (const n of list) {
        const ok = n && typeof n.user_uid === 'string' && typeof n.title === 'string' && typeof n.body === 'string'
          && typeof n.subroute === 'string' && n.subroute.startsWith('/');
        if (!ok) return { status: 422, body: { error: 'validation_error', error_message: 'invalid notification item' } };
      }
      const t = now();
      for (const n of list) notifications.push({ ...n, at: t });
      return { status: 201, body: { ok: true, count: list.length } };
    }

    // ---- dev-only helpers used by public/dev/mock-pi-sdk.js (the real Pi Browser does this part itself) ----
    if (method === 'POST' && path === '/_dev/payments') {
      if (!body.uid || !(Number(body.amount) > 0)) return bad('uid and a positive amount are required');
      return { status: 200, body: copy(createPayment(body)) };
    }
    if ((m = /^\/_dev\/payments\/([\w-]+)$/.exec(path)) && method === 'GET') {
      const p = payments.get(m[1]);
      return p ? { status: 200, body: copy(p) } : notFound;
    }
    if ((m = /^\/_dev\/payments\/([\w-]+)\/(pay|user-cancel)$/.exec(path)) && method === 'POST') {
      const p = payments.get(m[1]);
      if (!p) return notFound;
      if (m[2] === 'pay') {
        if (!p.status.developer_approved) return bad('payment is not approved by the app server yet');
        const txid = randomBytes(32).toString('hex');
        p.transaction = { txid, verified: true, _link: `https://mock.invalid/tx/${txid}` };
        p.status.transaction_verified = true;
      } else {
        p.status.user_cancelled = true;
      }
      return { status: 200, body: copy(p) };
    }
    if (method === 'GET' && path === '/_dev/notifications') return { status: 200, body: { notifications } };
    if (method === 'POST' && path === '/_dev/reset') {
      payments.clear();
      notifications.length = 0;
      return { status: 200, body: { ok: true } };
    }
    return notFound;
  }

  /** fetch()-compatible function so the Pi client can talk to the mock without any socket. */
  async function mockFetch(url, init = {}) {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/v2/, '') + u.search.replace(/^\?$/, '');
    const body = init.body ? JSON.parse(init.body) : {};
    const out = handle(init.method || 'GET', path, init.headers, body);
    return new Response(JSON.stringify(out.body), { status: out.status, headers: { 'Content-Type': 'application/json' } });
  }

  return { handle, fetch: mockFetch, state: { payments, notifications } };
}
