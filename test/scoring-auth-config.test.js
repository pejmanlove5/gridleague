import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { signSession, verifySession } from '../server/auth.js';
import { loadConfig } from '../server/config.js';
import { createLimiter } from '../server/ratelimit.js';
import { dayKey, daysBetween, weekKey } from '../server/util.js';
import { scorePlay } from '../shared/scoring.js';

describe('scoring', () => {
  test('classic: x1.5 up to half par, x1.0 at par, x0.4 from 3x par', () => {
    assert.equal(scorePlay('classic', 300_000, 0), 150);
    assert.equal(scorePlay('classic', 450_000, 0), 125);
    assert.equal(scorePlay('classic', 600_000, 0), 100);
    assert.equal(scorePlay('classic', 1_200_000, 0), 70);
    assert.equal(scorePlay('classic', 1_800_000, 0), 40);
    assert.equal(scorePlay('classic', 99_000_000, 0), 40);
  });
  test('mini: base 50, par 180 s', () => {
    assert.equal(scorePlay('mini', 90_000, 0), 75);
    assert.equal(scorePlay('mini', 180_000, 0), 50);
    assert.equal(scorePlay('mini', 540_000, 0), 20);
  });
  test('superhuman times are clamped to the minimum time', () => {
    assert.equal(scorePlay('classic', 1_000, 0), scorePlay('classic', 60_000, 0));
    assert.equal(scorePlay('mini', 0, 0), scorePlay('mini', 15_000, 0));
  });
  test('hints cost points but a solve is always worth at least 10% of base', () => {
    assert.equal(scorePlay('classic', 600_000, 2), 80);
    assert.equal(scorePlay('classic', 600_000, 50), 10);
    assert.equal(scorePlay('mini', 600_000, 50), 5);
  });
  test('unknown kinds throw', () => assert.throws(() => scorePlay('nope', 1000, 0)));
});

describe('session tokens', () => {
  const secret = 'x'.repeat(40);
  test('round trip', () => {
    const p = verifySession(secret, signSession(secret, 'u1', 1000), 2000);
    assert.equal(p.uid, 'u1');
  });
  test('rejects tampering, wrong secret, expiry and junk', () => {
    const tok = signSession(secret, 'u1', 1000, 5000);
    const [body, sig] = tok.split('.');
    const forgedBody = Buffer.from(JSON.stringify({ uid: 'admin', iat: 1000, exp: 99999999 })).toString('base64url');
    assert.equal(verifySession(secret, `${forgedBody}.${sig}`, 2000), null);
    assert.equal(verifySession(secret, `${body}.${sig.slice(0, -2)}AA`, 2000), null);
    assert.equal(verifySession('y'.repeat(40), tok, 2000), null);
    assert.equal(verifySession(secret, tok, 7000), null);
    for (const junk of ['', 'a', 'a.b.c', null, undefined, 42, 'x'.repeat(700)]) assert.equal(verifySession(secret, junk, 2000), null);
  });
});

describe('configuration', () => {
  test('production refuses to start without secrets and the Pi API key', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /PI_API_KEY[\s\S]*SESSION_SECRET[\s\S]*PUZZLE_SECRET/);
    assert.throws(() => loadConfig({ NODE_ENV: 'production', PI_API_KEY: 'k', SESSION_SECRET: 'short', PUZZLE_SECRET: 'x'.repeat(32) }), /SESSION_SECRET/);
  });
  test('production works with proper values and never enables sandbox by default', () => {
    const c = loadConfig({ NODE_ENV: 'production', PI_API_KEY: 'k', SESSION_SECRET: 'a'.repeat(32), PUZZLE_SECRET: 'b'.repeat(32), PI_VALIDATION_KEY: 'abc' });
    assert.equal(c.sandbox, false);
    assert.equal(c.mock, false);
  });
  test('mock Pi must never run in production', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production', MOCK_PI: '1' }), /MOCK_PI/);
  });
  test('development gets safe defaults and warnings', () => {
    const c = loadConfig({});
    assert.equal(c.sandbox, true);
    assert.ok(c.sessionSecret.length >= 32 && c.warnings.length >= 1);
  });
});

describe('helpers', () => {
  test('rate limiter refills over time', () => {
    let t = 0;
    const l = createLimiter({ capacity: 2, refillPerSec: 1, now: () => t });
    assert.ok(l.take('a') && l.take('a'));
    assert.equal(l.take('a'), false);
    t += 1000;
    assert.ok(l.take('a'));
    assert.ok(l.take('b'));
  });
  test('UTC day and week keys', () => {
    assert.equal(dayKey(Date.UTC(2026, 11, 2, 23, 59)), '2026-12-02');
    assert.equal(weekKey(Date.UTC(2026, 11, 2)), '2026-11-30'); // Wednesday -> Monday
    assert.equal(weekKey(Date.UTC(2026, 11, 6, 23, 59)), '2026-11-30'); // Sunday
    assert.equal(weekKey(Date.UTC(2026, 11, 7)), '2026-12-07');
    assert.equal(daysBetween('2026-12-02', '2026-12-05'), 3);
    assert.equal(daysBetween('2026-12-30', '2027-01-02'), 3);
  });
});
