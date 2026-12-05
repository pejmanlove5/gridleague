import { store } from './state.js';

export const LANGS = {
  en: 'English', fa: 'فارسی', ar: 'العربية', es: 'Español', id: 'Bahasa Indonesia', tr: 'Türkçe', vi: 'Tiếng Việt',
};
const RTL = new Set(['fa', 'ar']);

export let lang = 'en';
let dict = {};
let base = null;

export function pickInitialLang() {
  const saved = store.get('gl:lang');
  if (saved && LANGS[saved]) return saved;
  for (const l of navigator.languages || [navigator.language || 'en']) {
    const code = String(l).slice(0, 2).toLowerCase();
    if (LANGS[code]) return code;
  }
  return 'en';
}

export async function setLang(code) {
  if (!LANGS[code]) code = 'en';
  if (!base) base = (await import('./locales/en.js')).default;
  try {
    dict = code === 'en' ? base : (await import(`./locales/${code}.js`)).default;
  } catch {
    // A missing or broken translation must never block the app: fall back to English.
    code = 'en';
    dict = base;
  }
  lang = code;
  document.documentElement.lang = code;
  document.documentElement.dir = RTL.has(code) ? 'rtl' : 'ltr';
  store.set('gl:lang', code);
}

/** Translate `key`, replacing {placeholders}. Falls back to English, then to the key itself. */
export function t(key, params) {
  const s = dict[key] ?? base?.[key] ?? key;
  return params ? s.replace(/\{(\w+)\}/g, (_, k) => (params[k] ?? '')) : s;
}

const formats = new Map();
/** Numbers always use Latin digits so they match the board and the timer in every language. */
export function fmt(n) {
  if (!formats.has(lang)) formats.set(lang, new Intl.NumberFormat(`${lang}-u-nu-latn`));
  return formats.get(lang).format(n);
}

export function fmtClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function fmtDuration(ms) {
  const mins = Math.max(0, Math.ceil(ms / 60000));
  const d = Math.floor(mins / 1440);
  const hh = Math.floor((mins % 1440) / 60);
  const mm = mins % 60;
  if (d > 0) return t('time.dh', { d, h: hh });
  return t('time.hm', { h: hh, m: mm });
}
