import { createHmac, randomBytes } from 'node:crypto';
import { KINDS, generatePuzzle } from '../shared/sudoku.js';
import { scorePlay } from '../shared/scoring.js';
import { SUPPORTED_LANGS } from './config.js';
import { FREE_THEMES, MAX_SHIELDS } from './catalog.js';
import { tx } from './db.js';
import { GRACE_MS, HttpError, dayKey, daysBetween, parseDay, weekKey } from './util.js';

export const DAILY_KINDS = ['mini', 'classic'];
export const FREE_HINTS_PER_DAY = 2;
export const MAX_WRONG = 5;
export const MAX_REF_REWARDS = 10;
const PUZZLE_VERSION = 'v1';

const dayEndOf = (key) => parseDay(key) + 86_400_000;
const sanitizeName = (n) => (typeof n === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(n) ? n : null);

export function displayName(u) {
  if (u.anon || !u.username) return `Pioneer-${String(u.uid).slice(-4).toUpperCase()}`;
  return u.username;
}

export function createGame({ db, config, now, league }) {
  const puzzleCache = new Map();
  const st = {
    user: db.prepare('SELECT * FROM users WHERE uid = ?'),
    byRef: db.prepare('SELECT uid FROM users WHERE ref_code = ?'),
    insertUser: db.prepare('INSERT INTO users (uid, username, created_at, lang, ref_code, referrer_uid) VALUES (?, ?, ?, ?, ?, ?)'),
    setName: db.prepare('UPDATE users SET username = ? WHERE uid = ?'),
    setLang: db.prepare('UPDATE users SET lang = ? WHERE uid = ?'),
    setSettings: db.prepare('UPDATE users SET lang = ?, theme = ?, notify_optin = ?, anon = ? WHERE uid = ?'),
    countInvited: db.prepare('SELECT COUNT(*) AS n FROM users WHERE referrer_uid = ?'),
    play: db.prepare('SELECT * FROM plays WHERE uid = ? AND day = ? AND kind = ?'),
    playsForDay: db.prepare('SELECT * FROM plays WHERE uid = ? AND day = ?'),
    insertPlay: db.prepare('INSERT OR IGNORE INTO plays (uid, day, kind, started_at) VALUES (?, ?, ?, ?)'),
    hintsForDay: db.prepare('SELECT COALESCE(SUM(hints_used), 0) AS n FROM plays WHERE uid = ? AND day = ?'),
    addHint: db.prepare(`UPDATE plays SET hints_used = hints_used + 1,
      hint_cells = CASE WHEN hint_cells = '' THEN ? ELSE hint_cells || ',' || ? END WHERE id = ?`),
    useExtraHint: db.prepare('UPDATE users SET extra_hints = extra_hints - 1 WHERE uid = ? AND extra_hints > 0'),
    addWrong: db.prepare('UPDATE plays SET wrong = wrong + 1 WHERE id = ?'),
    finishPlay: db.prepare(`UPDATE plays SET status = 'solved', finished_at = ?, time_ms = ?, points = ?
      WHERE id = ? AND status = 'playing'`),
    updateProgress: db.prepare(`UPDATE users SET streak = ?, best_streak = ?, last_play_day = ?, shields = ?,
      points_total = points_total + ?, solved_total = solved_total + 1 WHERE uid = ?`),
    claimRef: db.prepare('UPDATE users SET ref_claimed = 1, shields = MIN(?, shields + 1) WHERE uid = ? AND ref_claimed = 0'),
    rewardReferrer: db.prepare(`UPDATE users SET shields = MIN(?, shields + 1), ref_rewarded = ref_rewarded + 1
      WHERE uid = ? AND ref_rewarded < ?`),
    board: db.prepare(`SELECT p.uid, p.points, p.time_ms, u.username, u.anon, u.supporter
      FROM plays p JOIN users u ON u.uid = p.uid
      WHERE p.day = ? AND p.kind = ? AND p.status = 'solved'
      ORDER BY p.points DESC, p.time_ms ASC, p.id ASC LIMIT ?`),
    boardCount: db.prepare("SELECT COUNT(*) AS n FROM plays WHERE day = ? AND kind = ? AND status = 'solved'"),
    rank: db.prepare(`SELECT COUNT(*) + 1 AS r FROM plays WHERE day = ? AND kind = ? AND status = 'solved'
      AND (points > ? OR (points = ? AND time_ms < ?))`),
    delPlays: db.prepare('DELETE FROM plays WHERE uid = ?'),
    delMembers: db.prepare('DELETE FROM league_members WHERE uid = ?'),
    delUser: db.prepare('DELETE FROM users WHERE uid = ?'),
    clearReferrer: db.prepare('UPDATE users SET referrer_uid = NULL WHERE referrer_uid = ?'),
    prunePlays: db.prepare('DELETE FROM plays WHERE day < ?'),
  };

  // ---------- puzzles ----------
  function getPuzzle(day, kind) {
    const key = `${PUZZLE_VERSION}:${day}:${kind}`;
    let p = puzzleCache.get(key);
    if (!p) {
      const seed = createHmac('sha256', config.puzzleSecret).update(key).digest().readUInt32BE(0);
      p = generatePuzzle(kind, seed);
      puzzleCache.set(key, p);
      if (puzzleCache.size > 12) puzzleCache.delete(puzzleCache.keys().next().value);
    }
    return p;
  }

  // ---------- users ----------
  const getUser = (uid) => st.user.get(uid) || null;

  function newRefCode() {
    for (let i = 0; i < 10; i++) {
      const code = randomBytes(8).toString('base64url').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 7);
      if (code.length === 7 && !st.byRef.get(code)) return code;
    }
    throw new Error('could not allocate a referral code');
  }

  function upsertUser({ uid, username, lang, ref }) {
    const name = sanitizeName(username);
    const existing = getUser(uid);
    if (existing) {
      if (name && name !== existing.username) st.setName.run(name, uid);
      if (!existing.lang && SUPPORTED_LANGS.includes(lang)) st.setLang.run(lang, uid);
      return getUser(uid);
    }
    let referrer = null;
    if (typeof ref === 'string' && /^[a-z0-9]{7}$/.test(ref)) referrer = st.byRef.get(ref)?.uid ?? null;
    st.insertUser.run(uid, name, now(), SUPPORTED_LANGS.includes(lang) ? lang : null, newRefCode(), referrer);
    return getUser(uid);
  }

  function streakView(u, today) {
    if (!u.last_play_day) return { streak: 0, state: 'new' };
    const gap = daysBetween(u.last_play_day, today);
    if (gap <= 0) return { streak: u.streak, state: 'done' };
    if (gap === 1) return { streak: u.streak, state: 'at_risk' };
    const missed = gap - 1;
    if (u.shields >= missed) return { streak: u.streak, state: 'shielded' };
    return { streak: 0, state: 'broken' };
  }

  function publicUser(u) {
    const s = streakView(u, dayKey(now()));
    return {
      name: displayName(u),
      anon: !!u.anon,
      lang: u.lang,
      theme: u.theme,
      ownedThemes: u.owned_themes ? u.owned_themes.split(',') : [],
      supporter: !!u.supporter,
      notify: !!u.notify_optin,
      streak: s.streak,
      streakState: s.state,
      bestStreak: u.best_streak,
      shields: u.shields,
      extraHints: u.extra_hints,
      pointsTotal: u.points_total,
      solvedTotal: u.solved_total,
      tier: u.tier,
      refCode: u.ref_code,
      invited: st.countInvited.get(u.uid).n,
    };
  }

  function updateSettings(uid, body) {
    const u = getUser(uid);
    const owned = u.owned_themes ? u.owned_themes.split(',') : [];
    let { lang, theme, notify, anon } = { lang: u.lang, theme: u.theme, notify: !!u.notify_optin, anon: !!u.anon };
    if (body.lang !== undefined) {
      if (!SUPPORTED_LANGS.includes(body.lang)) throw new HttpError(400, 'bad_lang');
      lang = body.lang;
    }
    if (body.theme !== undefined) {
      if (!FREE_THEMES.includes(body.theme) && !owned.includes(body.theme)) throw new HttpError(403, 'theme_locked');
      theme = body.theme;
    }
    if (body.notify !== undefined) notify = body.notify === true;
    if (body.anon !== undefined) anon = body.anon === true;
    st.setSettings.run(lang, theme, notify ? 1 : 0, anon ? 1 : 0, uid);
    return publicUser(getUser(uid));
  }

  // ---------- plays ----------
  const playView = (p) => ({
    status: p.status,
    startedAt: p.started_at,
    timeMs: p.time_ms,
    points: p.points,
    hintsUsed: p.hints_used,
  });

  function hintList(play, pz) {
    if (!play.hint_cells) return [];
    return play.hint_cells.split(',').map((c) => ({ cell: Number(c), digit: Number(pz.solution[Number(c)]) }));
  }

  function todayView(uid) {
    const day = dayKey(now());
    const kinds = {};
    for (const k of DAILY_KINDS) kinds[k] = { status: 'new' };
    for (const p of st.playsForDay.all(uid, day)) if (kinds[p.kind]) kinds[p.kind] = playView(p);
    const used = st.hintsForDay.get(uid, day).n;
    return { day, dayEndsAt: dayEndOf(day), kinds, freeHintsLeft: Math.max(0, FREE_HINTS_PER_DAY - used) };
  }

  function startPlay(uid, kind) {
    if (!DAILY_KINDS.includes(kind)) throw new HttpError(400, 'bad_kind');
    const t = now();
    const day = dayKey(t);
    st.insertPlay.run(uid, day, kind, t);
    const play = st.play.get(uid, day, kind);
    const pz = getPuzzle(day, kind);
    const out = {
      day,
      kind,
      size: KINDS[kind].n,
      status: play.status,
      startedAt: play.started_at,
      serverNow: t,
      puzzle: pz.puzzle,
      hints: hintList(play, pz),
    };
    if (play.status === 'solved') {
      out.result = playView(play);
      out.solution = pz.solution;
    }
    return out;
  }

  function loadPlay(uid, kind, day) {
    if (!DAILY_KINDS.includes(kind)) throw new HttpError(400, 'bad_kind');
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(parseDay(day))) {
      throw new HttpError(400, 'bad_day');
    }
    const t = now();
    if (t < parseDay(day)) throw new HttpError(400, 'bad_day');
    if (t >= dayEndOf(day) + GRACE_MS) throw new HttpError(410, 'day_over');
    const play = st.play.get(uid, day, kind);
    if (!play) throw new HttpError(404, 'not_started');
    return { play, pz: getPuzzle(day, kind), t };
  }

  function useHint(uid, kind, day, cell) {
    const { play, pz } = loadPlay(uid, kind, day);
    if (play.status !== 'playing') throw new HttpError(409, 'not_playing');
    const cells = KINDS[kind].n ** 2;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cells) throw new HttpError(400, 'bad_cell');
    if (pz.puzzle[cell] !== '0') throw new HttpError(400, 'not_empty');
    const digit = Number(pz.solution[cell]);
    const already = hintList(play, pz).some((h) => h.cell === cell);
    if (!already) {
      tx(db, () => {
        if (st.hintsForDay.get(uid, day).n >= FREE_HINTS_PER_DAY && st.useExtraHint.run(uid).changes !== 1) {
          throw new HttpError(402, 'no_hints');
        }
        st.addHint.run(String(cell), String(cell), play.id);
      });
    }
    const fresh = st.play.get(uid, day, kind);
    const u = getUser(uid);
    return {
      cell,
      digit,
      hintsUsed: fresh.hints_used,
      extraHints: u.extra_hints,
      freeHintsLeft: Math.max(0, FREE_HINTS_PER_DAY - st.hintsForDay.get(uid, day).n),
    };
  }

  /** Streak, shields, totals and the one-time referral reward for a solve on `day`. */
  function applyProgress(uid, day, points) {
    const u = getUser(uid);
    let streak = u.streak;
    let shields = u.shields;
    let shieldsUsed = 0;
    const last = u.last_play_day;
    if (!last) {
      streak = 1;
    } else {
      const gap = daysBetween(last, day);
      if (gap === 1) {
        streak += 1;
      } else if (gap > 1) {
        const missed = gap - 1;
        if (shields >= missed) {
          shields -= missed;
          shieldsUsed = missed;
          streak += 1;
        } else {
          streak = 1;
        }
      }
    }
    const newLast = !last || day > last ? day : last;
    st.updateProgress.run(streak, Math.max(u.best_streak, streak), newLast, shields, points, uid);

    let referral = null;
    if (u.referrer_uid && !u.ref_claimed) {
      st.claimRef.run(MAX_SHIELDS, uid);
      const rewarded = st.rewardReferrer.run(MAX_SHIELDS, u.referrer_uid, MAX_REF_REWARDS).changes === 1;
      referral = { shieldForYou: true, referrerRewarded: rewarded };
    }
    return { streak, shieldsUsed, referral };
  }

  function submit(uid, kind, day, grid) {
    const { play, pz, t } = loadPlay(uid, kind, day);
    if (play.status === 'solved') {
      return { already: true, result: playView(play), user: publicUser(getUser(uid)) };
    }
    if (play.wrong >= MAX_WRONG) throw new HttpError(429, 'locked');
    if (typeof grid !== 'string' || grid !== pz.solution) {
      st.addWrong.run(play.id);
      throw new HttpError(422, 'incorrect');
    }
    const timeMs = Math.max(0, t - play.started_at);
    const points = scorePlay(kind, timeMs, play.hints_used);
    let progress;
    tx(db, () => {
      if (st.finishPlay.run(t, timeMs, points, play.id).changes !== 1) throw new HttpError(409, 'already_finished');
      progress = applyProgress(uid, day, points);
      league.addPoints(uid, weekKey(parseDay(day)), points, t);
    });
    return {
      already: false,
      result: { status: 'solved', timeMs, points, hintsUsed: play.hints_used },
      rank: st.rank.get(day, kind, points, points, timeMs).r,
      solvers: st.boardCount.get(day, kind).n,
      streak: progress.streak,
      shieldsUsed: progress.shieldsUsed,
      referral: progress.referral,
      user: publicUser(getUser(uid)),
    };
  }

  // ---------- boards ----------
  function dailyBoard(uid, kind) {
    if (!DAILY_KINDS.includes(kind)) throw new HttpError(400, 'bad_kind');
    const day = dayKey(now());
    const rows = st.board.all(day, kind, 50).map((r, i) => ({
      rank: i + 1,
      name: displayName(r),
      supporter: !!r.supporter,
      points: r.points,
      timeMs: r.time_ms,
      me: r.uid === uid,
    }));
    const mine = st.play.get(uid, day, kind);
    let me = null;
    if (mine?.status === 'solved') {
      me = { rank: st.rank.get(day, kind, mine.points, mine.points, mine.time_ms).r, points: mine.points, timeMs: mine.time_ms };
    }
    return { scope: 'day', kind, day, total: st.boardCount.get(day, kind).n, rows, me };
  }

  function leagueBoard(uid) {
    const t = now();
    const week = weekKey(t);
    const s = league.standings(uid, week);
    const u = getUser(uid);
    if (!s) return { scope: 'league', week, tier: u.tier, tierName: ['bronze', 'silver', 'gold', 'sapphire', 'diamond'][u.tier], joined: false, rows: [] };
    return {
      scope: 'league',
      joined: true,
      week: s.week,
      tier: s.tier,
      tierName: s.tierName,
      size: s.size,
      rank: s.rank,
      points: s.points,
      promoteCut: s.promoteCut,
      demoteCut: s.demoteCut,
      endsAt: s.endsAt,
      rows: s.rows.map((r) => ({
        rank: r.rank,
        name: displayName(r),
        supporter: !!r.supporter,
        points: r.points,
        zone: r.zone,
        me: r.uid === uid,
      })),
    };
  }

  // ---------- housekeeping ----------
  function deleteAccount(uid) {
    tx(db, () => {
      st.clearReferrer.run(uid);
      st.delMembers.run(uid);
      st.delPlays.run(uid);
      st.delUser.run(uid);
    });
  }

  function prune(keepDays = 120) {
    st.prunePlays.run(dayKey(now() - keepDays * 86_400_000));
  }

  function warmUp() {
    const day = dayKey(now());
    for (const k of DAILY_KINDS) getPuzzle(day, k);
  }

  return {
    getPuzzle, getUser, upsertUser, publicUser, updateSettings, todayView,
    startPlay, useHint, submit, dailyBoard, leagueBoard, deleteAccount, prune, warmUp,
  };
}
