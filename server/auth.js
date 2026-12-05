import { createHmac, timingSafeEqual } from 'node:crypto';

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const b64u = (value) => Buffer.from(value).toString('base64url');

function mac(secret, body) {
  return createHmac('sha256', secret).update(body).digest();
}

/** Create a signed session token: base64url(payload).base64url(hmac). Stateless, sent as a Bearer token. */
export function signSession(secret, uid, nowMs, ttlMs = SESSION_TTL_MS) {
  const body = b64u(JSON.stringify({ uid, iat: nowMs, exp: nowMs + ttlMs }));
  return `${body}.${b64u(mac(secret, body))}`;
}

/** Returns the payload when the token is authentic and unexpired, otherwise null. */
export function verifySession(secret, token, nowMs) {
  if (typeof token !== 'string' || token.length > 600) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  let given;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  const expected = mac(secret, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.uid !== 'string' || typeof payload.exp !== 'number' || payload.exp <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}
