import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startTestApp } from './helpers.js';

const at = (d, h = 0, m = 0) => Date.UTC(2026, 11, d, h, m);

describe('HTTP API: sign-in, daily play, hints, boards, payments, streaks, leagues', () => {
  let t;
  let A; // alice
  let B; // bob
  let DAY;
  let bobClassic; // Bob's classic puzzle of 2026-12-02 (needed again after midnight)

  before(async () => {
    t = await startTestApp({ start: at(2, 10) });
    A = await t.login('u_alice', 'alice');
    B = await t.login('u_bob', 'bob');
    DAY = '2026-12-02';
  });
  after(() => t.close());

  test('sessions are required and cannot be forged', async () => {
    assert.equal((await t.call('GET', '/api/me')).status, 401);
    assert.equal((await t.call('GET', '/api/me', null, 'x.y')).status, 401);
    const forged = `${A.split('.')[0]}.${'A'.repeat(43)}`;
    assert.equal((await t.call('GET', '/api/me', null, forged)).status, 401);
  });

  test('Pi sign-in: invalid token refused, valid accepted, pseudonym when no username scope', async () => {
    const bad = await t.call('POST', '/api/auth', { accessToken: 'not-a-pi-token-xyz' });
    assert.equal(bad.status, 401);
    assert.equal(bad.json.error, 'pi_auth_failed');
    assert.equal((await t.call('POST', '/api/auth', {})).status, 400);
    const anon = await t.call('POST', '/api/auth', { accessToken: 'mock.u_cara' });
    assert.equal(anon.status, 200);
    assert.match(anon.json.user.name, /^Pioneer-/);
    const me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.user.name, 'alice');
    assert.equal(me.json.today.kinds.mini.status, 'new');
  });

  test('config endpoint and security headers', async () => {
    const r = await t.call('GET', '/api/config');
    assert.equal(r.status, 200);
    assert.equal(r.json.catalog.length, 6);
    assert.equal(r.json.freeHintsPerDay, 2);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self' https:\/\/sdk\.minepi\.com/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  test('daily mini: wrong grid refused, right grid scored once', async () => {
    let r = await t.call('POST', '/api/play/start', { kind: 'mini' }, A);
    assert.equal(r.status, 200);
    assert.equal(r.json.day, DAY);
    assert.equal(r.json.puzzle.length, 36);
    const solved = t.solution('mini', r.json.puzzle);
    assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: '1'.repeat(36) }, A)).status, 422);
    assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: 5 }, A)).status, 422);
    t.clock.now += 100_000;
    r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: solved }, A);
    assert.equal(r.status, 200);
    assert.deepEqual({ ...r.json.result }, { status: 'solved', timeMs: 100_000, points: 72, hintsUsed: 0 });
    assert.equal(r.json.rank, 1);
    assert.equal(r.json.streak, 1);
    r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: solved }, A);
    assert.equal(r.json.already, true);
    const me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.user.pointsTotal, 72);
    assert.equal(me.json.user.solvedTotal, 1);
  });

  test('resuming keeps the original start time; unknown kinds and days are rejected', async () => {
    const first = await t.call('POST', '/api/play/start', { kind: 'classic' }, A);
    t.clock.now += 5_000;
    const again = await t.call('POST', '/api/play/start', { kind: 'classic' }, A);
    assert.equal(again.json.startedAt, first.json.startedAt);
    assert.equal(again.json.serverNow - again.json.startedAt, 5_000);
    assert.equal((await t.call('POST', '/api/play/start', { kind: 'quick' }, A)).status, 400);
    assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-09', grid: 'x' }, A)).status, 400);
    assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: 'tomorrow', grid: 'x' }, A)).status, 400);
    assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: 'x' }, B)).status, 404, 'not started');
  });

  test('bob: a hint costs points', async () => {
    let r = await t.call('POST', '/api/play/start', { kind: 'mini' }, B);
    const puzzle = r.json.puzzle;
    r = await t.call('POST', '/api/play/hint', { kind: 'mini', day: DAY, cell: t.emptyCell(puzzle) }, B);
    assert.equal(r.status, 200);
    assert.equal(r.json.hintsUsed, 1);
    assert.equal(r.json.freeHintsLeft, 1);
    t.clock.now += 400_000;
    r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: DAY, grid: t.solution('mini', puzzle) }, B);
    assert.equal(r.json.result.points, 27);
    assert.equal(r.json.rank, 2);
  });

  test('hints: two free per day, then purchased hints; repeats are free; bad cells refused', async () => {
    const start = await t.call('POST', '/api/play/start', { kind: 'classic' }, B);
    const p = start.json.puzzle;
    bobClassic = p;
    const [c0, c1] = [t.emptyCell(p, 0), t.emptyCell(p, 1)];
    let r = await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: c0 }, B);
    assert.equal(r.json.freeHintsLeft, 0);
    const digit = r.json.digit;
    r = await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: c0 }, B);
    assert.equal(r.json.digit, digit);
    assert.equal(r.json.hintsUsed, 1, 'repeating a hint is free');
    assert.equal((await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: c1 }, B)).status, 402);
    t.db.prepare("UPDATE users SET extra_hints = 5 WHERE uid = 'u_bob'").run();
    r = await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: c1 }, B);
    assert.equal(r.status, 200);
    assert.equal(r.json.extraHints, 4);
    assert.equal(r.json.hintsUsed, 2);
    const given = [...p].findIndex((ch) => ch !== '0');
    assert.equal((await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: given }, B)).json.error, 'not_empty');
    assert.equal((await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: 81 }, B)).json.error, 'bad_cell');
    const resumed = await t.call('POST', '/api/play/start', { kind: 'classic' }, B);
    assert.deepEqual(resumed.json.hints.map((h) => h.cell).sort((a, b) => a - b), [c0, c1].sort((a, b) => a - b));
  });

  test('boards: daily ranking and league group', async () => {
    let r = await t.call('GET', '/api/leaderboard?scope=day&kind=mini', null, A);
    assert.deepEqual(r.json.rows.map((x) => [x.name, x.points]), [['alice', 72], ['bob', 27]]);
    assert.equal(r.json.me.rank, 1);
    assert.equal(r.json.total, 2);
    r = await t.call('GET', '/api/leaderboard?scope=league', null, B);
    assert.equal(r.json.joined, true);
    assert.equal(r.json.size, 2);
    assert.equal(r.json.rank, 2);
    assert.equal(r.json.rows.find((x) => x.me).name, 'bob');
    assert.equal((await t.call('GET', '/api/leaderboard?scope=nope', null, A)).status, 400);
    assert.equal((await t.call('GET', '/api/leaderboard?scope=day&kind=quick', null, A)).status, 400);
  });

  test('payments: approve, sign, complete credits once; replay and races are safe', async () => {
    const bought = await t.buy(A, 'u_alice', 'shield', 0.2);
    assert.equal(bought.done.status, 200);
    assert.equal(bought.done.json.user.shields, 1);
    const replay = await t.call('POST', '/api/payments/complete', { paymentId: bought.id, txid: bought.txid }, A);
    assert.equal(replay.json.user.shields, 1);
    assert.equal(t.db.prepare('SELECT status FROM payments WHERE payment_id = ?').get(bought.id).status, 'completed');

    const made = await t.call('POST', '/dev/mock/v2/_dev/payments', { uid: 'u_alice', amount: 0.1, metadata: { product: 'hints5' } });
    const id = made.json.identifier;
    await t.call('POST', '/api/payments/approve', { paymentId: id }, A);
    const paid = await t.call('POST', `/dev/mock/v2/_dev/payments/${id}/pay`, {});
    const body = { paymentId: id, txid: paid.json.transaction.txid };
    const both = await Promise.all([t.call('POST', '/api/payments/complete', body, A), t.call('POST', '/api/payments/complete', body, A)]);
    assert.deepEqual(both.map((x) => x.status), [200, 200]);
    const me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.user.extraHints, 5, 'credited exactly once');
  });

  test('payments: tampering is rejected', async () => {
    const make = (uid, amount, product) => t.call('POST', '/dev/mock/v2/_dev/payments', { uid, amount, metadata: { product } });
    let r = await t.call('POST', '/api/payments/approve', { paymentId: (await make('u_alice', 0.01, 'shield')).json.identifier }, A);
    assert.equal(r.json.error, 'amount_mismatch');
    r = await t.call('POST', '/api/payments/approve', { paymentId: (await make('u_alice', 5, 'gold_bar')).json.identifier }, A);
    assert.equal(r.json.error, 'unknown_product');
    r = await t.call('POST', '/api/payments/approve', { paymentId: (await make('u_bob', 0.2, 'shield')).json.identifier }, A);
    assert.equal(r.status, 403);
    assert.equal((await t.call('POST', '/api/payments/approve', { paymentId: '../x' }, A)).status, 400);
    assert.equal((await t.call('POST', '/api/payments/approve', { paymentId: 'doesnotexist1' }, A)).status, 404);

    const p = (await make('u_alice', 0.3, 'theme_sunset')).json.identifier;
    await t.call('POST', '/api/payments/approve', { paymentId: p }, A);
    r = await t.call('POST', '/api/payments/complete', { paymentId: p, txid: 'a'.repeat(64) }, A);
    assert.equal(r.json.error, 'tx_not_verified', 'cannot complete before the user paid');
    const paid = await t.call('POST', `/dev/mock/v2/_dev/payments/${p}/pay`, {});
    r = await t.call('POST', '/api/payments/complete', { paymentId: p, txid: 'b'.repeat(64) }, A);
    assert.equal(r.json.error, 'txid_mismatch');
    assert.equal((await t.call('POST', '/api/payments/complete', { paymentId: p, txid: 'zz' }, A)).json.error, 'bad_txid');
    assert.equal((await t.call('POST', '/api/payments/complete', { paymentId: p, txid: paid.json.transaction.txid }, B)).status, 403);
    const ok = await t.call('POST', '/api/payments/complete', { paymentId: p, txid: paid.json.transaction.txid }, A);
    assert.equal(ok.status, 200);
  });

  test('payments: shield cap, owned items, incomplete payments', async () => {
    for (let i = 0; i < 3; i++) assert.equal((await t.buy(B, 'u_bob', 'shield', 0.2)).done.status, 200);
    const capped = await t.buy(B, 'u_bob', 'shield', 0.2);
    assert.equal(capped.approved.json.error, 'shield_max');
    assert.equal((await t.call('GET', '/api/me', null, B)).json.user.shields, 3);

    const own = await t.buy(B, 'u_bob', 'supporter', 0.5);
    assert.equal(own.done.json.user.supporter, true);
    assert.equal((await t.buy(B, 'u_bob', 'supporter', 0.5)).approved.json.error, 'already_owned');

    // The app crashed after the user paid: Pi hands the payment back through onIncompletePaymentFound.
    const made = await t.call('POST', '/dev/mock/v2/_dev/payments', { uid: 'u_bob', amount: 0.1, metadata: { product: 'hints5' } });
    const id = made.json.identifier;
    await t.call('POST', '/api/payments/approve', { paymentId: id }, B);
    await t.call('POST', `/dev/mock/v2/_dev/payments/${id}/pay`, {});
    const before = (await t.call('GET', '/api/me', null, B)).json.user.extraHints;
    let r = await t.call('POST', '/api/payments/incomplete', { paymentId: id }, B);
    assert.equal(r.json.state, 'completed');
    assert.equal(r.json.user.extraHints, before + 5);
    r = await t.call('POST', '/api/payments/incomplete', { paymentId: id }, B);
    assert.equal(r.json.state, 'closed');

    const never = await t.call('POST', '/dev/mock/v2/_dev/payments', { uid: 'u_bob', amount: 0.1, metadata: { product: 'hints5' } });
    r = await t.call('POST', '/api/payments/incomplete', { paymentId: never.json.identifier }, B);
    assert.equal(r.json.state, 'cancelled');
  });

  test('grace period: yesterday can be finished until 02:00 UTC, not after', async () => {
    const c = await t.login('u_carol', 'carol');
    await t.call('POST', '/api/play/start', { kind: 'classic' }, c);
    t.clock.now = at(3, 1, 30);
    let r = await t.call('POST', '/api/play/submit', { kind: 'classic', day: DAY, grid: t.solution('classic', bobClassic) }, B);
    assert.equal(r.status, 200, 'bob finishes within the grace period');
    assert.equal(r.json.result.hintsUsed, 2);
    assert.ok(r.json.result.points >= 10);
    t.clock.now = at(3, 2, 0);
    r = await t.call('POST', '/api/play/submit', { kind: 'classic', day: DAY, grid: 'x' }, c);
    assert.equal(r.status, 410);
    assert.equal(r.json.error, 'day_over');
    assert.equal((await t.call('POST', '/api/play/hint', { kind: 'classic', day: DAY, cell: 0 }, c)).status, 410);
  });

  test('a shield covers one missed day and the streak continues', async () => {
    t.clock.now = at(4, 10);
    let me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.user.streakState, 'shielded');
    assert.equal(me.json.user.streak, 1);
    const start = await t.call('POST', '/api/play/start', { kind: 'classic' }, A);
    t.clock.now += 700_000;
    const r = await t.call('POST', '/api/play/submit', { kind: 'classic', day: '2026-12-04', grid: t.solution('classic', start.json.puzzle) }, A);
    assert.equal(r.json.streak, 2);
    assert.equal(r.json.shieldsUsed, 1);
    me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.user.shields, 0);
    assert.equal(me.json.user.bestStreak, 2);
    assert.equal(me.json.user.streakState, 'done');
  });

  test('a broken streak resets without shields', async () => {
    const d = await t.login('u_dora', 'dora');
    let p = await t.call('POST', '/api/play/start', { kind: 'mini' }, d);
    t.clock.now += 120_000;
    await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-04', grid: t.solution('mini', p.json.puzzle) }, d);
    t.clock.now = at(7, 12);
    assert.equal((await t.call('GET', '/api/me', null, d)).json.user.streakState, 'broken');
    assert.equal((await t.call('GET', '/api/me', null, d)).json.user.streak, 0);
    p = await t.call('POST', '/api/play/start', { kind: 'mini' }, d);
    const r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-07', grid: t.solution('mini', p.json.puzzle) }, d);
    assert.equal(r.json.streak, 1);
    assert.equal(r.json.user.bestStreak, 1);
  });

  test('five wrong answers lock a puzzle for the day', async () => {
    const e = await t.login('u_erin', 'erin');
    const p = await t.call('POST', '/api/play/start', { kind: 'mini' }, e);
    for (let i = 0; i < 5; i++) assert.equal((await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-07', grid: '2'.repeat(36) }, e)).status, 422);
    const r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-07', grid: t.solution('mini', p.json.puzzle) }, e);
    assert.equal(r.status, 429);
    assert.equal(r.json.error, 'locked');
  });

  test('week rollover: the league is settled once and reported', async () => {
    await t.app.tick();
    const me = await t.call('GET', '/api/me', null, A);
    assert.equal(me.json.lastWeek.week, '2026-11-30');
    assert.equal(me.json.lastWeek.result, 'stayed');
    assert.equal(me.json.lastWeek.rank, 1);
    assert.equal(me.json.league.joined, false, 'a new week starts unranked until the first solve');
    const processed = t.db.prepare('SELECT COUNT(*) AS n FROM league_processed').get().n;
    await t.app.tick();
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM league_processed').get().n, processed);
  });

  test('referral: both players get a shield after the invited player\'s first solve', async () => {
    const me = await t.call('GET', '/api/me', null, A);
    const code = me.json.user.refCode;
    assert.match(code, /^[a-z0-9]{7}$/);
    const before = me.json.user.shields;
    const login = await t.call('POST', '/api/auth', { accessToken: 'mock.u_finn.finn', ref: code });
    const F = login.json.token;
    assert.equal(login.json.user.shields, 0);
    const p = await t.call('POST', '/api/play/start', { kind: 'mini' }, F);
    t.clock.now += 90_000;
    const r = await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-07', grid: t.solution('mini', p.json.puzzle) }, F);
    assert.equal(r.json.referral.referrerRewarded, true);
    assert.equal(r.json.user.shields, 1);
    const after = await t.call('GET', '/api/me', null, A);
    assert.equal(after.json.user.shields, before + 1);
    assert.equal(after.json.user.invited, 1);
    const again = await t.call('POST', '/api/auth', { accessToken: 'mock.u_finn.finn', ref: code });
    assert.equal(again.json.user.shields, 1, 'logging in again with a code does nothing');
  });

  test('settings: language, themes (free and bought), privacy', async () => {
    assert.equal((await t.call('POST', '/api/settings', { lang: 'es' }, A)).json.user.lang, 'es');
    assert.equal((await t.call('POST', '/api/settings', { lang: 'xx' }, A)).status, 400);
    assert.equal((await t.call('POST', '/api/settings', { theme: 'aurora' }, A)).json.error, 'theme_locked');
    assert.equal((await t.call('POST', '/api/settings', { theme: 'light' }, A)).json.user.theme, 'light');
    const bought = await t.buy(A, 'u_alice', 'theme_aurora', 0.3);
    assert.deepEqual(bought.done.json.user.ownedThemes, ['sunset', 'aurora']);
    assert.equal(bought.done.json.user.theme, 'aurora');
    assert.equal((await t.buy(A, 'u_alice', 'theme_aurora', 0.3)).approved.json.error, 'already_owned');
    assert.equal((await t.call('POST', '/api/settings', { theme: 'default' }, A)).json.user.theme, 'default');
    assert.equal((await t.call('POST', '/api/settings', { theme: 'aurora' }, A)).json.user.theme, 'aurora');
    const anon = await t.call('POST', '/api/settings', { anon: true, notify: true }, A);
    assert.equal(anon.json.user.anon, true);
    assert.match(anon.json.user.name, /^Pioneer-/);
    const board = await t.call('GET', '/api/leaderboard?scope=day&kind=mini', null, B);
    assert.ok(board.json.rows.every((row) => row.name !== 'alice'), 'alice is hidden once she asks for privacy');
  });

  test('account deletion removes personal data', async () => {
    const g = await t.login('u_gone', 'gone');
    await t.call('POST', '/api/play/start', { kind: 'mini' }, g);
    assert.equal((await t.call('POST', '/api/account/delete', {}, g)).status, 400);
    assert.equal((await t.call('POST', '/api/account/delete', { confirm: true }, g)).status, 200);
    assert.equal((await t.call('GET', '/api/me', null, g)).status, 401);
    for (const table of ['users', 'plays', 'league_members']) {
      assert.equal(t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE uid = 'u_gone'`).get().n, 0, table);
    }
  });

  test('unknown routes and bad bodies', async () => {
    assert.equal((await t.call('GET', '/api/nope')).status, 404);
    assert.equal((await t.call('POST', '/api/settings', { lang: 1 }, A)).status, 400);
  });
});

describe('abuse protection', () => {
  test('sign-in attempts are rate limited per client', async () => {
    const t = await startTestApp();
    const statuses = [];
    for (let i = 0; i < 40; i++) statuses.push((await t.call('POST', '/api/auth', { accessToken: 'not-a-valid-token' })).status);
    assert.ok(statuses.slice(0, 30).every((s) => s === 401));
    assert.ok(statuses.slice(30).every((s) => s === 429));
    await t.close();
  });

  test('oversized bodies are refused', async () => {
    const t = await startTestApp();
    const r = await t.call('POST', '/api/auth', { accessToken: 'x'.repeat(40_000) });
    assert.equal(r.status, 413);
    await t.close();
  });
});
