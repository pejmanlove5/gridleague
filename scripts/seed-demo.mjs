// Fills a DEVELOPMENT database with 12 fictional players so the leaderboards and leagues are not empty.
// The names below are made up. Never run this against a production database.
//
//   MOCK_PI=1 npm run dev                         # terminal 1 (fake Pi, local database)
//   node scripts/seed-demo.mjs http://127.0.0.1:8080 ./data/gridleague.db     # terminal 2
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { scorePlay } from '../shared/scoring.js';
import { solve } from '../shared/sudoku.js';

export const DEMO_NAMES = ['sara_pi', 'amir_k', 'nasim_77', 'kourosh', 'mina', 'farid_dev', 'leila', 'omid_pi', 'zahra', 'reza', 'shabnam', 'kian'];

async function call(base, method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

/** Signs the demo players in through the mock Pi, lets each solve today's puzzles, then spreads times and league points. */
export async function seedDemoPlayers({ base, dbPath }) {
  for (const name of DEMO_NAMES) {
    const { token } = await call(base, 'POST', '/api/auth', { accessToken: `mock.u_${name}.${name}` });
    for (const kind of ['mini', 'classic']) {
      const s = await call(base, 'POST', '/api/play/start', { kind }, token);
      await call(base, 'POST', '/api/play/submit', { kind, day: s.day, grid: solve(s.puzzle, kind, { limit: 1 }).solution.join('') }, token);
    }
  }
  const db = new DatabaseSync(dbPath);
  DEMO_NAMES.forEach((name, i) => {
    const uid = `u_${name}`;
    const miniMs = (70 + i * 19) * 1000;
    const classicMs = (250 + i * 58) * 1000;
    const miniPts = scorePlay('mini', miniMs, i % 3 === 0 ? 1 : 0);
    const classicPts = scorePlay('classic', classicMs, i % 4 === 0 ? 1 : 0);
    db.prepare("UPDATE plays SET time_ms=?, points=? WHERE uid=? AND kind='mini'").run(miniMs, miniPts, uid);
    db.prepare("UPDATE plays SET time_ms=?, points=? WHERE uid=? AND kind='classic'").run(classicMs, classicPts, uid);
    const extra = 20 + ((i * 47) % 150);
    db.prepare('UPDATE league_members SET points=? WHERE uid=?').run(miniPts + classicPts + extra, uid);
    db.prepare('UPDATE users SET streak=?, best_streak=?, points_total=?, solved_total=? WHERE uid=?')
      .run(1 + (i % 6), 2 + (i % 9), miniPts + classicPts + extra * 4, 6 + i, uid);
  });
  db.close();
  return DEMO_NAMES.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [base, dbPath] = process.argv.slice(2);
  if (!base || !dbPath) {
    console.error('usage: node scripts/seed-demo.mjs <server url> <path to the development sqlite file>');
    process.exit(1);
  }
  console.log('seeded', await seedDemoPlayers({ base, dbPath }), 'sample players');
}
