import { createServer } from 'node:http';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { openDb } from '../server/db.js';
import { solve } from '../shared/sudoku.js';

/** Boots the whole app in-process (mock Pi, in-memory SQLite, controllable clock) on a random port. */
export async function startTestApp({ start = Date.UTC(2026, 11, 2, 10, 0, 0), env = {} } = {}) {
  const config = loadConfig({ MOCK_PI: '1', NODE_ENV: 'test', ...env });
  const db = openDb(':memory:');
  const clock = { now: start };
  const app = createApp({ config, db, now: () => clock.now });
  const server = createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, body, token) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, headers: res.headers };
  }

  const login = async (uid, name) =>
    (await call('POST', '/api/auth', { accessToken: name ? `mock.${uid}.${name}` : `mock.${uid}` })).json.token;
  const solution = (kind, puzzle) => solve(puzzle, kind, { limit: 1 }).solution.join('');
  const emptyCell = (puzzle, nth = 0) => {
    let seen = -1;
    for (let i = 0; i < puzzle.length; i++) if (puzzle[i] === '0' && ++seen === nth) return i;
    return -1;
  };
  /** Create a payment the way the Pi Browser would, let the app approve it, "sign" it, then complete it. */
  async function buy(token, uid, product, amount) {
    const made = await call('POST', '/dev/mock/v2/_dev/payments', { uid, amount, memo: product, metadata: { product } });
    const id = made.json.identifier;
    const approved = await call('POST', '/api/payments/approve', { paymentId: id }, token);
    if (approved.status !== 200) return { id, approved };
    const paid = await call('POST', `/dev/mock/v2/_dev/payments/${id}/pay`, {});
    const done = await call('POST', '/api/payments/complete', { paymentId: id, txid: paid.json.transaction.txid }, token);
    return { id, approved, paid, done, txid: paid.json.transaction.txid };
  }

  return {
    config, db, clock, app, base, call, login, solution, emptyCell, buy,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}
