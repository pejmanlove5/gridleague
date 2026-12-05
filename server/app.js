import { readFile, stat } from 'node:fs/promises';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { KINDS } from '../shared/sudoku.js';
import { signSession, verifySession } from './auth.js';
import { CATALOG, MAX_SHIELDS, publicCatalog } from './catalog.js';
import { SUPPORTED_LANGS } from './config.js';
import { createGame, FREE_HINTS_PER_DAY } from './game.js';
import { createLeague } from './league.js';
import { createMockPi } from './mock-pi.js';
import { createNotifier } from './notify.js';
import { createPayments } from './payments.js';
import { createPiClient, PiApiError } from './pi.js';
import { createLimiter } from './ratelimit.js';
import { HttpError, dayKey, log, readJson, weekKey } from './util.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const SHARED_DIR = fileURLToPath(new URL('../shared/', import.meta.url));
const VERSION = '0.1.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.webmanifest']);

export function buildCsp(cfg) {
  const d = [
    "default-src 'self'",
    "script-src 'self' https://sdk.minepi.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.minepi.com https://*.pinet.com",
    "frame-src 'self' https://*.minepi.com https://*.pinet.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  // Pi Browser may load apps inside a frame (iOS), so framing is allowed unless you pin ancestors yourself.
  if (cfg.frameAncestors) d.push(`frame-ancestors ${cfg.frameAncestors}`);
  return d.join('; ');
}

export function createApp({ config, db, now = Date.now, fetchImpl }) {
  const mockPi = config.mock ? createMockPi({ now, apiKey: config.piApiKey }) : null;
  const pi = createPiClient({
    base: config.mock ? 'http://mock.pi/v2' : config.piApiBase,
    apiKey: config.piApiKey,
    fetchImpl: mockPi ? mockPi.fetch : fetchImpl || fetch,
  });
  const league = createLeague({ db, now });
  const game = createGame({ db, config, now, league });
  const payments = createPayments({ db, pi, game, now });
  const notifier = createNotifier({ db, pi, config, now });

  const ipLimiter = createLimiter({ capacity: 300, refillPerSec: 10, now });
  const authLimiter = createLimiter({ capacity: 30, refillPerSec: 0.5, now });
  const userLimiter = createLimiter({ capacity: 40, refillPerSec: 1, now });

  const getMeta = db.prepare('SELECT value FROM meta WHERE key = ?');
  const setMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

  const csp = config.cspMode === 'off' ? null : buildCsp(config);

  // ------------------------------------------------------------------ helpers
  function clientIp(req) {
    if (config.trustProxy) {
      const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function securityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (csp) res.setHeader('Content-Security-Policy', csp);
    if (config.prod) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }

  function sendJson(res, status, body) {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(data),
      'Cache-Control': 'no-store',
    });
    res.end(data);
  }

  function sendError(req, res, err) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const isApi = req.url.startsWith('/api/') || req.url.startsWith('/dev/mock/');
    let status = 500;
    let code = 'internal';
    if (err instanceof HttpError) {
      status = err.status;
      code = err.code;
    } else if (err instanceof PiApiError) {
      status = 502;
      code = 'pi_unavailable';
    } else {
      log('error', 'unhandled', { url: req.url.split('?')[0], message: String(err?.message || err) });
    }
    if (isApi) return sendJson(res, status, { error: code });
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(status === 404 ? 'Not found' : `Error: ${code}`);
  }

  const bearer = (req) => {
    const h = req.headers.authorization || '';
    return h.startsWith('Bearer ') ? h.slice(7) : '';
  };

  // ------------------------------------------------------------------ API
  const routes = new Map();
  const route = (method, path, opts, fn) => routes.set(`${method} ${path}`, { opts, fn });

  function leagueSummary(uid) {
    const { rows, scope, ...rest } = game.leagueBoard(uid);
    return rest;
  }

  route('GET', '/api/config', {}, () => ({
    appName: config.appName,
    version: VERSION,
    sandbox: config.sandbox,
    mock: config.mock,
    now: now(),
    day: dayKey(now()),
    langs: SUPPORTED_LANGS,
    catalog: publicCatalog(),
    maxShields: MAX_SHIELDS,
    freeHintsPerDay: FREE_HINTS_PER_DAY,
    notifications: config.enableNotifications,
    kinds: KINDS,
    publicUrl: config.publicUrl,
  }));

  route('POST', '/api/auth', { strict: true }, async ({ body }) => {
    const token = body.accessToken;
    if (typeof token !== 'string' || token.length < 8 || token.length > 2048) throw new HttpError(400, 'bad_token');
    let me;
    try {
      me = await pi.me(token);
    } catch (err) {
      if (err instanceof PiApiError && (err.status === 401 || err.status === 403)) throw new HttpError(401, 'pi_auth_failed');
      throw new HttpError(502, 'pi_unavailable');
    }
    if (!me || typeof me.uid !== 'string' || !/^[\w-]{1,64}$/.test(me.uid)) throw new HttpError(502, 'pi_unavailable');
    const user = game.upsertUser({ uid: me.uid, username: me.username, lang: body.lang, ref: body.ref });
    return { token: signSession(config.sessionSecret, user.uid, now()), user: game.publicUser(user) };
  });

  route('GET', '/api/me', { auth: true }, ({ uid }) => ({
    user: game.publicUser(game.getUser(uid)),
    today: game.todayView(uid),
    league: leagueSummary(uid),
    lastWeek: league.lastWeek(uid),
    serverNow: now(),
  }));

  route('POST', '/api/settings', { auth: true }, ({ uid, body }) => ({ user: game.updateSettings(uid, body) }));
  route('POST', '/api/play/start', { auth: true }, ({ uid, body }) => game.startPlay(uid, body.kind));
  route('POST', '/api/play/hint', { auth: true }, ({ uid, body }) => game.useHint(uid, body.kind, body.day, body.cell));
  route('POST', '/api/play/submit', { auth: true }, ({ uid, body }) => game.submit(uid, body.kind, body.day, body.grid));

  route('GET', '/api/leaderboard', { auth: true }, ({ uid, url }) => {
    const scope = url.searchParams.get('scope') || 'day';
    if (scope === 'league') return game.leagueBoard(uid);
    if (scope === 'day') return game.dailyBoard(uid, url.searchParams.get('kind') || 'classic');
    throw new HttpError(400, 'bad_scope');
  });

  route('POST', '/api/payments/approve', { auth: true }, ({ uid, body }) => payments.approve(uid, body.paymentId));
  route('POST', '/api/payments/complete', { auth: true }, ({ uid, body }) => payments.complete(uid, body.paymentId, body.txid));
  route('POST', '/api/payments/cancel', { auth: true }, ({ uid, body }) => payments.cancel(uid, body.paymentId));
  route('POST', '/api/payments/incomplete', { auth: true }, ({ uid, body }) => payments.incomplete(uid, body.paymentId));

  route('POST', '/api/account/delete', { auth: true }, ({ uid, body }) => {
    if (body.confirm !== true) throw new HttpError(400, 'confirm_required');
    game.deleteAccount(uid);
    return { ok: true };
  });

  async function handleApi(req, res, url) {
    const r = routes.get(`${req.method} ${url.pathname}`);
    if (!r) throw new HttpError(404, 'not_found');
    const ip = clientIp(req);
    if (!ipLimiter.take(ip) || (r.opts.strict && !authLimiter.take(ip))) throw new HttpError(429, 'rate_limited');
    let uid = null;
    if (r.opts.auth) {
      const payload = verifySession(config.sessionSecret, bearer(req), now());
      if (!payload || !game.getUser(payload.uid)) throw new HttpError(401, 'unauthorized');
      uid = payload.uid;
      if (!userLimiter.take(uid)) throw new HttpError(429, 'rate_limited');
    }
    const body = req.method === 'POST' ? await readJson(req) : {};
    sendJson(res, 200, await r.fn({ req, url, body, uid }));
  }

  async function handleMock(req, res, url) {
    const path = url.pathname.slice('/dev/mock/v2'.length) || '/';
    const body = req.method === 'POST' ? await readJson(req) : {};
    const out = mockPi.handle(req.method, path, req.headers, body);
    sendJson(res, out.status, out.body);
  }

  // ------------------------------------------------------------------ static files
  const fileCache = new Map();

  const escapeHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /** Fills %%PLACEHOLDERS%% in the HTML files. Every value is HTML-escaped, so a bad env value cannot inject markup. */
  function transformHtml(text) {
    const contact = config.contact
      ? `<a href="mailto:${escapeHtml(config.contact)}">${escapeHtml(config.contact)}</a>`
      : 'the developer (the contact details are on the app\u2019s listing in the Pi Developer Portal)';
    return text
      .replaceAll('%%PI_SDK%%', config.mock ? '/dev/mock-pi-sdk.js' : 'https://sdk.minepi.com/pi-sdk.js')
      .replaceAll('%%APP_NAME%%', escapeHtml(config.appName))
      .replaceAll('%%DESIGNER%%', escapeHtml(config.designer))
      .replaceAll('%%CONTACT%%', contact);
  }

  async function loadFile(abs, ext) {
    const s = await stat(abs);
    if (!s.isFile()) return null;
    const cached = fileCache.get(abs);
    if (cached && cached.mtimeMs === s.mtimeMs && cached.size === s.size) return cached;
    let body = await readFile(abs);
    if (ext === '.html') body = Buffer.from(transformHtml(body.toString('utf8')));
    const entry = {
      mtimeMs: s.mtimeMs,
      size: s.size,
      etag: `W/"${body.length.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`,
      body,
      gz: COMPRESSIBLE.has(ext) && body.length > 1024 ? gzipSync(body) : null,
    };
    fileCache.set(abs, entry);
    return entry;
  }

  async function resolveFile(pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'bad_path');
    }
    if (rel.includes('\0')) throw new HttpError(400, 'bad_path');
    if (rel.endsWith('/')) rel += 'index.html';
    let root = PUBLIC_DIR;
    if (rel.startsWith('/shared/')) {
      root = SHARED_DIR;
      rel = rel.slice('/shared'.length);
    } else if (rel.startsWith('/dev/') && !config.mock) {
      return null;
    }
    const candidates = [rel];
    if (!extname(rel)) candidates.push(`${rel}.html`);
    for (const c of candidates) {
      const abs = join(root, c);
      if (abs !== root && !abs.startsWith(root.endsWith(sep) ? root : root + sep)) throw new HttpError(403, 'forbidden');
      try {
        const entry = await loadFile(abs, extname(abs));
        if (entry) return { entry, ext: extname(abs) };
      } catch (err) {
        if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR' && err.code !== 'EISDIR') throw err;
      }
    }
    return null;
  }

  async function serveStatic(req, res, pathname) {
    let found = await resolveFile(pathname);
    // Single-page-app fallback for deep links such as /daily (Pi notification sub-routes).
    if (!found && !extname(pathname) && !pathname.startsWith('/dev/')) found = await resolveFile('/index.html');
    if (!found) throw new HttpError(404, 'not_found');
    const { entry, ext } = found;
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ETag: entry.etag,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === entry.etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    const useGz = entry.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    const body = useGz ? entry.gz : entry.body;
    if (useGz) headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  // ------------------------------------------------------------------ http entry point
  async function handler(req, res) {
    try {
      securityHeaders(res);
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        throw new HttpError(400, 'bad_url');
      }
      const { pathname } = url;
      if (pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (config.mock && pathname.startsWith('/dev/mock/v2')) return await handleMock(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
      if (pathname === '/healthz') return sendJson(res, 200, { ok: true, day: dayKey(now()), version: VERSION });
      if (pathname === '/validation-key.txt' && config.validationKey) {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(config.validationKey);
      }
      return await serveStatic(req, res, pathname);
    } catch (err) {
      sendError(req, res, err);
    }
  }

  // ------------------------------------------------------------------ background work
  async function tick() {
    const done = league.processEnded();
    if (done.length) log('info', 'league weeks processed', { weeks: done });
    game.warmUp();
    const day = dayKey(now());
    if (getMeta.get('pruned_day')?.value !== day) {
      game.prune();
      league.prune();
      setMeta.run('pruned_day', day);
    }
    ipLimiter.sweep();
    authLimiter.sweep();
    userLimiter.sweep();
    await notifier.dailyReminder();
  }

  return { handler, tick, services: { pi, game, league, payments, notifier, mockPi }, weekKey };
}
