import { ApiError, api, loadMe, setToken, storedToken } from './api.js';
import { $, h } from './h.js';
import { icon } from './icons.js';
import { pickInitialLang, setLang, t, fmt, lang } from './i18n.js';
import { initPi, rememberReferral, sdkReady } from './pi.js';
import { patch, state, store, subscribe } from './state.js';
import { applyTheme } from './ui.js';
import { homeView } from './views/home.js';
import { leagueView } from './views/league.js';
import { dailyView, practiceView } from './views/play.js';
import { profileView } from './views/profile.js';
import { shopView } from './views/shop.js';

const TABS = [['#/', 'nav.today', 'grid'], ['#/league', 'nav.league', 'trophy'], ['#/store', 'nav.store', 'bag'], ['#/me', 'nav.me', 'user']];
const VIEWS = {
  '': () => homeView(),
  league: (arg) => leagueView(arg),
  store: () => shopView(),
  me: () => profileView(),
  play: (arg) => (['mini', 'classic'].includes(arg) ? dailyView(arg) : homeView()),
  practice: (arg) => practiceView(arg),
};
const TAB_OF = { '': 0, play: 0, practice: 0, league: 1, store: 2, me: 3 };

let shell;
let main;
let chipFlame;
let chipShield;
let current = null;

function buildShell() {
  const app = $('#app');
  chipFlame = h('span', { class: 'chip flame', hidden: true }, icon('flame'), h('span'));
  chipShield = h('span', { class: 'chip shield', hidden: true, title: t('home.shields') }, icon('shield'), h('span'));
  main = h('main', { class: 'view', id: 'view', tabindex: '-1' });
  shell = h(
    'div',
    { class: 'shell' },
    state.cfg?.mock ? h('div', { class: 'demo-banner' }, t('demo.banner')) : null,
    h('header', { class: 'topbar' },
      h('a', { class: 'brand', href: '#/' }, h('img', { src: 'assets/logo.svg', alt: '', width: 30, height: 30 }), state.cfg?.appName || 'GridLeague'),
      h('div', { class: 'chips' }, chipFlame, chipShield)),
    main,
    h('nav', { class: 'tabbar', 'aria-label': t('nav.label') },
      TABS.map(([href, key, ic]) => h('a', { class: 'tab', href }, icon(ic), t(key)))),
  );
  app.replaceChildren(shell, h('div', { id: 'toasts', 'aria-live': 'polite' }));
  updateChips();
}

function updateChips() {
  if (!chipFlame) return;
  const u = state.user;
  chipFlame.hidden = !u;
  chipShield.hidden = !u;
  if (u) {
    chipFlame.lastChild.textContent = fmt(u.streak);
    chipShield.lastChild.textContent = fmt(u.shields);
    chipShield.title = t('home.shields');
  }
}

function route() {
  const [name = '', arg] = location.hash.replace(/^#\/?/, '').split('/');
  current?.destroy?.();
  const make = VIEWS[name] || VIEWS[''];
  current = make(arg);
  main.replaceChildren(current.el);
  shell.dataset.mode = name === 'play' || (name === 'practice' && arg) ? 'play' : 'tabs';
  document.querySelectorAll('.tab').forEach((a, i) => {
    if (i === (TAB_OF[name] ?? 0)) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

function adoptPreferences() {
  const u = state.user;
  if (!u) return Promise.resolve();
  if (u.theme) applyTheme(u.theme);
  return u.lang && u.lang !== lang ? setLang(u.lang) : Promise.resolve();
}

function fixDeepLink() {
  // Pi notification sub-routes arrive as paths (e.g. /daily); the app itself uses hash routes.
  const map = { '/daily': '#/', '/league': '#/league', '/store': '#/store' };
  const hash = map[location.pathname];
  if (hash) history.replaceState(null, '', `/${location.search}${hash}`);
}

async function boot() {
  rememberReferral();
  await setLang(pickInitialLang());
  applyTheme(store.get('gl:theme') || 'default');
  try {
    patch({ cfg: await api('GET', '/api/config') });
  } catch (err) {
    buildShell();
    main.replaceChildren(h('div', { class: 'card center stack' },
      h('p', null, err instanceof ApiError && err.code === 'offline' ? t('common.offline') : t('common.error')),
      h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, t('common.retry'))));
    return;
  }
  if (await sdkReady()) initPi(state.cfg);
  const token = storedToken();
  if (token) {
    setToken(token);
    try {
      await loadMe();
      await adoptPreferences();
    } catch {
      /* expired session: the player signs in again when needed */
    }
  }
  buildShell();
  fixDeepLink();
  subscribe(updateChips);
  window.addEventListener('hashchange', route);
  window.addEventListener('gl:relang', () => {
    buildShell();
    route();
  });
  route();
}

boot();
