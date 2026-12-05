import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { reminderText } from '../server/notify.js';
import { PiApiError, createPiClient } from '../server/pi.js';
import { startTestApp } from './helpers.js';

describe('Pi Platform API client', () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const pi = createPiClient({ base: 'https://api.minepi.com/v2', apiKey: 'SECRET', fetchImpl });

  test('user calls use Bearer, app calls use the Key header', async () => {
    calls.length = 0;
    await pi.me('user-token');
    await pi.getPayment('abc');
    assert.equal(calls[0].url, 'https://api.minepi.com/v2/me');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer user-token');
    assert.equal(calls[1].init.headers.Authorization, 'Key SECRET');
  });

  test('payment endpoints and bodies', async () => {
    calls.length = 0;
    await pi.approve('p1');
    await pi.complete('p1', 'tx9');
    await pi.cancel('p1');
    await pi.getPayment('a/b');
    assert.deepEqual(calls.map((c) => [c.init.method, c.url.replace('https://api.minepi.com/v2', '')]), [
      ['POST', '/payments/p1/approve'],
      ['POST', '/payments/p1/complete'],
      ['POST', '/payments/p1/cancel'],
      ['GET', '/payments/a%2Fb'],
    ]);
    assert.equal(calls[1].init.body, JSON.stringify({ txid: 'tx9' }));
  });

  test('notifications use the documented body shape', async () => {
    calls.length = 0;
    const items = [{ user_uid: 'u1', title: 'T', body: 'B', subroute: '/daily' }];
    await pi.notify(items);
    assert.equal(calls[0].url, 'https://api.minepi.com/v2/in_app_notifications/notify');
    assert.deepEqual(JSON.parse(calls[0].init.body), { notifications: items });
  });

  test('HTTP errors and timeouts become PiApiError', async () => {
    const failing = createPiClient({
      base: 'https://x/v2', apiKey: 'k', fetchImpl: async () => new Response('{"error":"unauthorized"}', { status: 401 }),
    });
    await assert.rejects(failing.me('t'), (e) => e instanceof PiApiError && e.status === 401 && e.body.error === 'unauthorized');
    const hanging = createPiClient({
      base: 'https://x/v2', apiKey: 'k', timeoutMs: 20,
      fetchImpl: (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    });
    await assert.rejects(hanging.me('t'), (e) => e instanceof PiApiError && e.status === 504);
  });
});

describe('daily reminder (Pi Notification Center)', () => {
  test('text exists for every language and mentions the streak', () => {
    for (const lang of ['en', 'fa', 'ar', 'es', 'id', 'tr', 'vi']) {
      const [title, body] = reminderText(lang, 7);
      assert.ok(title.length > 3 && body.includes('7'), lang);
      assert.ok(!reminderText(lang, 0)[1].includes('{n}'));
    }
    assert.deepEqual(reminderText('xx', 0), reminderText('en', 0));
  });

  test('only opted-in players who have not solved yet get one message per day', async () => {
    const t = await startTestApp({ start: Date.UTC(2026, 11, 2, 6), env: { ENABLE_NOTIFICATIONS: '1', NOTIFY_HOUR_UTC: '7' } });
    const sent = t.app.services.mockPi.state.notifications;
    const A = await t.login('u_a', 'a');
    const B = await t.login('u_b', 'b');
    await t.login('u_c', 'c'); // never opted in
    await t.call('POST', '/api/settings', { notify: true, lang: 'fa' }, A);
    await t.call('POST', '/api/settings', { notify: true }, B);
    const p = await t.call('POST', '/api/play/start', { kind: 'mini' }, B);
    t.clock.now += 120_000;
    await t.call('POST', '/api/play/submit', { kind: 'mini', day: '2026-12-02', grid: t.solution('mini', p.json.puzzle) }, B);

    await t.app.tick();
    assert.equal(sent.length, 0, 'too early in the day');

    t.clock.now = Date.UTC(2026, 11, 2, 7, 30);
    await t.app.tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].user_uid, 'u_a');
    assert.equal(sent[0].subroute, '/daily');
    assert.match(sent[0].title, /[؀-ۿ]/, 'Persian text for a Persian player');
    await t.app.tick();
    assert.equal(sent.length, 1, 'never twice on the same day');

    t.clock.now = Date.UTC(2026, 11, 3, 8);
    await t.app.tick();
    assert.deepEqual(sent.slice(1).map((n) => n.user_uid).sort(), ['u_a', 'u_b']);
    assert.match(sent.find((n) => n.user_uid === 'u_b').body, /1-day/, 'streak is mentioned for b');
    await t.close();
  });

  test('disabled by default', async () => {
    const t = await startTestApp({ start: Date.UTC(2026, 11, 2, 12) });
    const A = await t.login('u_a', 'a');
    await t.call('POST', '/api/settings', { notify: true }, A);
    await t.app.tick();
    assert.equal(t.app.services.mockPi.state.notifications.length, 0);
    await t.close();
  });
});
