import { tx } from './db.js';
import { DAY_MS, GRACE_MS, weekEnd, weekKey } from './util.js';

export const TIERS = ['bronze', 'silver', 'gold', 'sapphire', 'diamond'];
export const GROUP_SIZE = 30;

/** How many players move up / down in a group of n (0 = nobody moves in tiny groups). */
export const cutFor = (n) => (n < 6 ? 0 : Math.min(5, Math.floor(n / 3)));

export function createLeague({ db, now }) {
  const st = {
    member: db.prepare('SELECT * FROM league_members WHERE week = ? AND uid = ?'),
    userTier: db.prepare('SELECT tier FROM users WHERE uid = ?'),
    openGroup: db.prepare(`
      SELECT g.id AS id, COUNT(m.uid) AS n
      FROM league_groups g LEFT JOIN league_members m ON m.group_id = g.id
      WHERE g.week = ? AND g.tier = ?
      GROUP BY g.id HAVING COUNT(m.uid) < ?
      ORDER BY n DESC, g.id ASC LIMIT 1`),
    newGroup: db.prepare('INSERT INTO league_groups (week, tier) VALUES (?, ?)'),
    addMember: db.prepare('INSERT INTO league_members (week, uid, group_id, tier) VALUES (?, ?, ?, ?)'),
    addPoints: db.prepare('UPDATE league_members SET points = points + ?, last_scored_at = ? WHERE week = ? AND uid = ?'),
    groupRows: db.prepare(`
      SELECT m.uid, m.points, m.tier, m.last_scored_at, u.username, u.anon, u.supporter
      FROM league_members m JOIN users u ON u.uid = m.uid
      WHERE m.group_id = ?
      ORDER BY m.points DESC, m.last_scored_at ASC, m.uid ASC`),
    pendingWeeks: db.prepare('SELECT DISTINCT week FROM league_members WHERE week NOT IN (SELECT week FROM league_processed) ORDER BY week'),
    groupsOfWeek: db.prepare('SELECT id FROM league_groups WHERE week = ?'),
    setResult: db.prepare('UPDATE league_members SET final_rank = ?, result = ? WHERE week = ? AND uid = ?'),
    setTier: db.prepare('UPDATE users SET tier = ? WHERE uid = ?'),
    markProcessed: db.prepare('INSERT OR IGNORE INTO league_processed (week, processed_at) VALUES (?, ?)'),
    lastWeek: db.prepare('SELECT * FROM league_members WHERE week = ? AND uid = ? AND result IS NOT NULL'),
    groupSize: db.prepare('SELECT COUNT(*) AS n FROM league_members WHERE group_id = ?'),
    pruneMembers: db.prepare('DELETE FROM league_members WHERE week < ?'),
    pruneGroups: db.prepare('DELETE FROM league_groups WHERE week < ?'),
    pruneProcessed: db.prepare('DELETE FROM league_processed WHERE week < ?'),
  };

  function ensureMember(uid, week) {
    const existing = st.member.get(week, uid);
    if (existing) return existing;
    const tier = st.userTier.get(uid)?.tier ?? 0;
    let group = st.openGroup.get(week, tier, GROUP_SIZE);
    if (!group) group = { id: Number(st.newGroup.run(week, tier).lastInsertRowid) };
    st.addMember.run(week, uid, group.id, tier);
    return st.member.get(week, uid);
  }

  /** Add league points for `uid` in `week` (placing the player into a group on first score). */
  function addPoints(uid, week, points, atMs) {
    ensureMember(uid, week);
    st.addPoints.run(points, atMs, week, uid);
  }

  function zones(n, tier) {
    const k = cutFor(n);
    return { k, up: tier < TIERS.length - 1 ? k : 0, down: tier > 0 ? k : 0 };
  }

  /** Current standings for the player's group, or null when they have not scored this week. */
  function standings(uid, week, { limit = 30 } = {}) {
    const me = st.member.get(week, uid);
    if (!me) return null;
    const rows = st.groupRows.all(me.group_id);
    const n = rows.length;
    const z = zones(n, me.tier);
    const mapped = rows.map((r, i) => {
      const rank = i + 1;
      let zone = null;
      if (z.up && rank <= z.up) zone = 'promote';
      else if (z.down && rank > n - z.down) zone = 'demote';
      return { rank, uid: r.uid, username: r.username, anon: r.anon, supporter: r.supporter, points: r.points, zone };
    });
    const mine = mapped.find((r) => r.uid === uid);
    return {
      week,
      tier: me.tier,
      tierName: TIERS[me.tier],
      groupId: me.group_id,
      size: n,
      rank: mine.rank,
      points: me.points,
      promoteCut: z.up,
      demoteCut: z.down,
      endsAt: weekEnd(week),
      rows: mapped.slice(0, limit),
    };
  }

  /** Result of the previous week for the player (null when they did not play or it is not processed yet). */
  function lastWeek(uid) {
    const week = weekKey(now() - 7 * DAY_MS);
    const r = st.lastWeek.get(week, uid);
    if (!r) return null;
    return {
      week,
      tier: r.tier,
      tierName: TIERS[r.tier],
      rank: r.final_rank,
      points: r.points,
      result: r.result,
      size: st.groupSize.get(r.group_id).n,
    };
  }

  function processWeek(week) {
    tx(db, () => {
      for (const g of st.groupsOfWeek.all(week)) {
        const rows = st.groupRows.all(g.id);
        const n = rows.length;
        const { up, down } = zones(n, rows[0]?.tier ?? 0);
        rows.forEach((m, i) => {
          const rank = i + 1;
          let result = 'stayed';
          let tier = m.tier;
          if (up && rank <= up) {
            result = 'promoted';
            tier = m.tier + 1;
          } else if (down && rank > n - down) {
            result = 'demoted';
            tier = m.tier - 1;
          }
          st.setResult.run(rank, result, week, m.uid);
          if (tier !== m.tier) st.setTier.run(tier, m.uid);
        });
      }
      st.markProcessed.run(week, now());
    });
  }

  /** Promote/demote everybody in weeks that ended (plus the grace period). Idempotent. Returns processed weeks. */
  function processEnded() {
    const t = now();
    const done = [];
    for (const { week } of st.pendingWeeks.all()) {
      if (t >= weekEnd(week) + GRACE_MS) {
        processWeek(week);
        done.push(week);
      }
    }
    return done;
  }

  function prune(keepWeeks = 10) {
    const cutoff = weekKey(now() - keepWeeks * 7 * DAY_MS);
    st.pruneMembers.run(cutoff);
    st.pruneGroups.run(cutoff);
    st.pruneProcessed.run(cutoff);
  }

  return { addPoints, standings, lastWeek, processEnded, processWeek, prune };
}
