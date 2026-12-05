import { h } from '../h.js';
import { icon } from '../icons.js';
import { fmt, fmtDuration, t } from '../i18n.js';
import { ensureSignedIn } from '../session.js';
import { serverNow, state, subscribe } from '../state.js';
import { miniGrid, tierBadge } from '../ui.js';

const PATTERN = { mini: [0, 4, 8], classic: [0, 2, 4, 6, 8] };

export function homeView() {
  const el = h('div', { class: 'stack' });
  let timer = null;
  let last = { user: null, today: null, league: null };

  function puzzleCard(kind) {
    const k = state.today?.kinds?.[kind] || { status: 'new' };
    const status = k.status === 'solved' ? 'solved' : k.status === 'playing' ? 'playing' : 'new';
    return h(
      'a',
      { class: 'card puzzle-card plain', href: `#/play/${kind}` },
      miniGrid(kind, PATTERN[kind]),
      h(
        'div',
        { class: 'grow' },
        h('h3', null, t(`kind.${kind}`)),
        h('p', { class: 'muted small' }, t(`kind.${kind}Desc`)),
        h('span', { class: `status ${status}` }, status === 'solved' ? icon('check') : null, t(`status.${status}`)),
      ),
      status === 'solved'
        ? h('b', { class: 'pts' }, t('home.points', { n: fmt(k.points) }))
        : h('span', { class: 'btn primary small' }, status === 'playing' ? t('home.resume') : t('home.play')),
    );
  }

  function signedOut() {
    const how = (ic, key) => h('div', { class: 'card how' }, h('div', { class: 'shop-ico' }, icon(ic)), h('p', { class: 'grow' }, t(key)));
    return [
      h(
        'section',
        { class: 'hero stack' },
        h('h1', null, t('home.heroTitle')),
        h('p', null, t('home.heroText')),
        h('button', { type: 'button', class: 'btn primary block', onclick: async () => { if (await ensureSignedIn()) render(); } }, icon('bolt'), t('auth.signIn')),
        h('a', { class: 'btn block', href: '#/practice' }, icon('grid'), t('home.practice')),
      ),
      how('grid', 'home.how1'),
      how('flame', 'home.how2'),
      how('trophy', 'home.how3'),
      h('p', { class: 'muted small center' }, t('about.credit')),
    ];
  }

  function signedIn() {
    const u = state.user;
    const today = state.today;
    const l = state.league;
    const countdown = h('p', { class: 'muted small center' });
    const tick = () => {
      if (today) countdown.textContent = t('home.newIn', { t: fmtDuration(today.dayEndsAt - serverNow()) });
    };
    tick();
    timer = setInterval(tick, 30_000);
    return [
      h(
        'div',
        { class: 'card row-flex' },
        h('div', { class: 'shop-ico' }, icon('flame')),
        h('div', { class: 'grow' }, h('h2', null, t('home.streakDays', { n: fmt(u.streak) })), h('p', { class: 'muted small' }, t(`streak.${u.streakState}`))),
      ),
      h('h2', null, t('home.daily')),
      puzzleCard('mini'),
      puzzleCard('classic'),
      countdown,
      h(
        'a',
        { class: 'card row-flex plain', href: '#/league' },
        h('div', { class: 'shop-ico' }, icon('trophy')),
        h(
          'div',
          { class: 'grow' },
          h('h2', null, t('home.leagueTitle')),
          h('p', { class: 'muted small' }, l?.joined ? t('home.leagueRank', { tier: t(`tier.${l.tierName}`), rank: fmt(l.rank), size: fmt(l.size) }) : t('home.leagueJoin')),
        ),
        tierBadge(l?.tierName || 'bronze'),
      ),
      h(
        'a',
        { class: 'card row-flex plain', href: '#/practice' },
        h('div', { class: 'shop-ico' }, icon('bolt')),
        h('div', { class: 'grow' }, h('h2', null, t('home.practice')), h('p', { class: 'muted small' }, t('home.practiceDesc'))),
      ),
    ];
  }

  function render() {
    clearInterval(timer);
    last = { user: state.user, today: state.today, league: state.league };
    el.replaceChildren(...(state.user ? signedIn() : signedOut()));
  }

  const unsub = subscribe((s) => {
    if (s.user !== last.user || s.today !== last.today || s.league !== last.league) render();
  });
  render();
  return { el, destroy() { clearInterval(timer); unsub(); } };
}
