export class HttpError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
  }
}

export const DAY_MS = 86_400_000;
/** Players may finish yesterday's puzzle for this long after UTC midnight (timezone fairness). */
export const GRACE_MS = 2 * 60 * 60 * 1000;

/** UTC calendar day as YYYY-MM-DD. */
export function dayKey(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function parseDay(key) {
  return Date.parse(`${key}T00:00:00Z`);
}

export function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / DAY_MS);
}

/** UTC start (Monday) of the week containing `ms`, as YYYY-MM-DD. */
export function weekKey(ms) {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return dayKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow));
}

export function weekEnd(key) {
  return parseDay(key) + 7 * DAY_MS;
}

export function log(level, msg, extra = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }));
}

export async function readJson(req, limit = 32 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'payload_too_large');
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('shape');
    return value;
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

export function isInt(v, min, max) {
  return Number.isInteger(v) && v >= min && v <= max;
}
