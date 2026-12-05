import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { openDb } from '../server/db.js';
import { GROUP_SIZE, cutFor, createLeague } from '../server/league.js';
import { DAY_MS, GRACE_MS, weekEnd } from '../server/util.js';

const WEEK = '2026-11-30';

describe('weekly leagues', () => {
  let db;
  let clock;
  let league;
  const addUser = (uid, tier = 0) => db.prepare('INSERT INTO users (uid, username, created_at, tier) VALUES (?, ?, 0, ?)').run(uid, uid, tier);
  const tierOf = (uid) => db.prepare('SELECT tier FROM users WHERE uid = ?').get(uid).tier;
  const score = (uid, pts, at = 1) => league.addPoints(uid, WEEK, pts, at);

  beforeEach(() => {
    db = openDb(':memory:');
    clock = Date.UTC(2026, 11, 2);
    league = createLeague({ db, now: () => clock });
  });

  test('cutFor: nobody moves in tiny groups, at most 5 elsewhere', () => {
    assert.deepEqual([0, 5, 6, 9, 12, 15, 30].map(cutFor), [0, 0, 2, 3, 4, 5, 5]);
  });

  test('players are grouped by tier and groups hold at most 30', () => {
    for (let i = 0; i < GROUP_SIZE + 1; i++) addUser(`b${i}`, 0);
    addUser('s0', 1);
    for (let i = 0; i < GROUP_SIZE + 1; i++) score(`b${i}`, 10 + i);
    score('s0', 5);
    const groups = db.prepare('SELECT group_id, COUNT(*) AS n FROM league_members GROUP BY group_id ORDER BY n DESC').all();
    assert.equal(groups.length, 3);
    assert.deepEqual(groups.map((g) => g.n), [GROUP_SIZE, 1, 1]);
    assert.equal(league.standings('s0', WEEK).size, 1);
  });

  test('standings order by points, then who got there first', () => {
    for (const u of ['a', 'b', 'c']) addUser(u);
    score('a', 50, 100);
    score('b', 80, 200);
    score('c', 50, 50);
    const s = league.standings('a', WEEK);
    assert.deepEqual(s.rows.map((r) => r.uid), ['b', 'c', 'a']);
    assert.equal(s.rank, 3);
  });

  test('promotion and relegation after the week ends', () => {
    for (let i = 0; i < 12; i++) addUser(`p${i}`, 1);
    for (let i = 0; i < 12; i++) score(`p${i}`, 100 - i); // p0 is first
    clock = weekEnd(WEEK) + GRACE_MS - 1;
    assert.deepEqual(league.processEnded(), [], 'not before the grace period is over');
    clock = weekEnd(WEEK) + GRACE_MS;
    assert.deepEqual(league.processEnded(), [WEEK]);
    for (let i = 0; i < 12; i++) {
      const expected = i < 4 ? 2 : i >= 8 ? 0 : 1;
      assert.equal(tierOf(`p${i}`), expected, `p${i}`);
    }
    clock += DAY_MS * 3;
    assert.deepEqual(league.processEnded(), [], 'idempotent');
    for (let i = 0; i < 12; i++) assert.equal(tierOf(`p${i}`), i < 4 ? 2 : i >= 8 ? 0 : 1);
  });

  test('last week result is reported to the player', () => {
    for (let i = 0; i < 6; i++) addUser(`q${i}`, 1);
    for (let i = 0; i < 6; i++) score(`q${i}`, 60 - i * 5);
    clock = weekEnd(WEEK) + GRACE_MS;
    league.processEnded();
    clock = Date.UTC(2026, 11, 8); // next week
    const top = league.lastWeek('q0');
    assert.equal(top.result, 'promoted');
    assert.equal(top.tierName, 'silver');
    assert.equal(top.rank, 1);
    assert.equal(league.lastWeek('q5').result, 'demoted');
    assert.equal(league.lastWeek('q2').result, 'stayed');
  });

  test('bronze cannot be relegated and diamond cannot be promoted', () => {
    for (let i = 0; i < 6; i++) addUser(`d${i}`, 4);
    for (let i = 0; i < 6; i++) addUser(`z${i}`, 0);
    for (let i = 0; i < 6; i++) { score(`d${i}`, 90 - i); score(`z${i}`, 90 - i); }
    clock = weekEnd(WEEK) + GRACE_MS;
    league.processEnded();
    assert.equal(tierOf('d0'), 4);
    assert.equal(tierOf('d5'), 3);
    assert.equal(tierOf('z0'), 1);
    assert.equal(tierOf('z5'), 0);
  });

  test('groups smaller than six never move', () => {
    for (let i = 0; i < 5; i++) addUser(`t${i}`, 2);
    for (let i = 0; i < 5; i++) score(`t${i}`, 10 * (i + 1));
    clock = weekEnd(WEEK) + GRACE_MS;
    league.processEnded();
    for (let i = 0; i < 5; i++) assert.equal(tierOf(`t${i}`), 2);
  });
});
