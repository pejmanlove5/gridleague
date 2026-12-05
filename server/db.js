import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA_V1 = `
CREATE TABLE users (
  uid            TEXT PRIMARY KEY,
  username       TEXT,
  created_at     INTEGER NOT NULL,
  lang           TEXT,
  anon           INTEGER NOT NULL DEFAULT 0,
  theme          TEXT NOT NULL DEFAULT 'default',
  owned_themes   TEXT NOT NULL DEFAULT '',
  supporter      INTEGER NOT NULL DEFAULT 0,
  notify_optin   INTEGER NOT NULL DEFAULT 0,
  streak         INTEGER NOT NULL DEFAULT 0,
  best_streak    INTEGER NOT NULL DEFAULT 0,
  last_play_day  TEXT,
  shields        INTEGER NOT NULL DEFAULT 0,
  extra_hints    INTEGER NOT NULL DEFAULT 0,
  points_total   INTEGER NOT NULL DEFAULT 0,
  solved_total   INTEGER NOT NULL DEFAULT 0,
  tier           INTEGER NOT NULL DEFAULT 0,
  ref_code       TEXT UNIQUE,
  referrer_uid   TEXT,
  ref_claimed    INTEGER NOT NULL DEFAULT 0,
  ref_rewarded   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX users_referrer ON users(referrer_uid);

CREATE TABLE plays (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  uid         TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  day         TEXT NOT NULL,
  kind        TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'playing',
  hints_used  INTEGER NOT NULL DEFAULT 0,
  hint_cells  TEXT NOT NULL DEFAULT '',
  wrong       INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER,
  time_ms     INTEGER,
  points      INTEGER,
  UNIQUE (uid, day, kind)
);
CREATE INDEX plays_board ON plays(day, kind, status, points DESC, time_ms ASC);

CREATE TABLE payments (
  payment_id   TEXT PRIMARY KEY,
  uid          TEXT NOT NULL,
  product      TEXT NOT NULL,
  amount       REAL NOT NULL,
  status       TEXT NOT NULL,
  txid         TEXT,
  created_at   INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX payments_uid ON payments(uid);

CREATE TABLE league_groups (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  week TEXT NOT NULL,
  tier INTEGER NOT NULL
);
CREATE INDEX league_groups_week_tier ON league_groups(week, tier);

CREATE TABLE league_members (
  week           TEXT NOT NULL,
  uid            TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  group_id       INTEGER NOT NULL REFERENCES league_groups(id) ON DELETE CASCADE,
  tier           INTEGER NOT NULL,
  points         INTEGER NOT NULL DEFAULT 0,
  last_scored_at INTEGER,
  final_rank     INTEGER,
  result         TEXT,
  PRIMARY KEY (week, uid)
);
CREATE INDEX league_members_group ON league_members(group_id, points DESC);

CREATE TABLE league_processed (
  week         TEXT PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
`;

const MIGRATIONS = [SCHEMA_V1];

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return db;
}

/** Run `fn` inside one transaction. Synchronous on purpose: node:sqlite is synchronous too. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
