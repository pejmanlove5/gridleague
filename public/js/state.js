// One small observable store shared by all views.
export const state = {
  cfg: null,
  token: null,
  user: null,
  today: null,
  league: null,
  lastWeek: null,
  offset: 0, // server clock minus device clock (ms)
  piReady: false,
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function patch(p) {
  Object.assign(state, p);
  for (const fn of listeners) fn(state);
}

export const serverNow = () => Date.now() + state.offset;

export const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* private mode or blocked storage: the app still works */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};
