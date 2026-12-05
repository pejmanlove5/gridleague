import { patch, state, store } from './state.js';

const TOKEN_KEY = 'gl:token';

export function setToken(token) {
  if (token) store.set(TOKEN_KEY, token);
  else store.remove(TOKEN_KEY);
  patch({ token: token || null });
}

export const storedToken = () => store.get(TOKEN_KEY);

export class ApiError extends Error {
  constructor(status, code) {
    super(code || `http_${status}`);
    this.status = status;
    this.code = code || `http_${status}`;
  }
}

/** JSON request helper. The session travels as a Bearer token (cookies do not work inside Pi Browser on iOS). */
export async function api(method, path, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'offline');
  }
  let json = {};
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    if (res.status === 401 && state.token && !path.startsWith('/api/auth')) {
      setToken(null);
      patch({ user: null, today: null, league: null, lastWeek: null });
    }
    throw new ApiError(res.status, json.error);
  }
  return json;
}

/** Refresh profile, today's status and league summary in one round trip. */
export async function loadMe() {
  const me = await api('GET', '/api/me');
  patch({ user: me.user, today: me.today, league: me.league, lastWeek: me.lastWeek, offset: me.serverNow - Date.now() });
  return me;
}
