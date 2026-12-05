import { ApiError, api } from '../api.js';
import { h } from '../h.js';
import { icon } from '../icons.js';
import { fmt, fmtClock, fmtDuration, t } from '../i18n.js';
import { ensureSignedIn } from '../session.js';
import { serverNow, state } from '../state.js';
import { tierBadge } from '../ui.js';

const TABS = ['mine', 'mini', 'classic'];

export function leagueView(arg) {
  let tab = arg === 'today' ? 'classic' : 'mine';
  let dead = false;
  const body = h('div', { class: 'stack' });
  const seg = h('div', { class: 'seg', role: 'tablist' });

  const drawTabs = () =>
    seg.replaceChildren(
      ...TABS.map((k) =>
        h('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': String(k === tab),
          onclick: () => {
            tab = k;
            drawTabs();
            load();
          },
        }, k === 'mine' ? t('league.mine') : t(`kind.${k}`)),
      ),
    );

  const cta = () =>
    h('div', { class: 'card center stack' }, h('p', { class: 'muted' }, t('league.signIn')),
      h('button', { type: 'button', class: 'btn primary', onclick: async () => { if (await ensureSignedIn()) load(); } }, icon('bolt'), t('auth.signIn')));

  const row = (r, extra = '') =>
    h(
      'div',
      { class: `item ${r.me ? 'me' : ''} ${r.zone || ''}` },
      h('span', { class: 'rank' }, fmt(r.rank)),
      h('span', { class: 'name' }, r.name, r.supporter ? [' ', icon('star')] : null),
      extra ? h('span', { class: 'muted small' }, extra) : null,
      h('b', { class: 'pts' }, fmt(r.points)),
    );

  function drawLeague(r) {
    if (!r.joined) {
      return [h('div', { class: 'card stack center' }, tierBadge(r.tierName), h('p', { class: 'muted' }, t('league.empty')), lastWeekCard())];
    }
    const out = [
      h(
        'div',
        { class: 'card stack' },
        h('div', { class: 'row-flex' }, tierBadge(r.tierName), h('span', { class: 'grow muted small' }, t('league.rankOf', { rank: fmt(r.rank), size: fmt(r.size) })), h('b', { class: 'pts' }, `${fmt(r.points)}`)),
        h('p', { class: 'muted small' }, t('league.weekEnds', { t: fmtDuration(r.endsAt - serverNow()) })),
        h('div', { class: 'legend' },
          r.promoteCut ? h('span', null, h('i', { class: 'dot good' }), t('league.promote')) : null,
          r.demoteCut ? h('span', null, h('i', { class: 'dot bad' }), t('league.demote')) : null),
      ),
      h('div', { class: 'list' }, r.rows.map((x) => row(x))),
    ];
    const lw = lastWeekCard();
    if (lw) out.push(lw);
    return out;
  }

  function lastWeekCard() {
    const lw = state.lastWeek;
    if (!lw) return null;
    return h('div', { class: 'card row-flex' }, icon('trophy'),
      h('p', { class: 'grow' }, t('league.last', { tier: t(`tier.${lw.tierName}`), rank: fmt(lw.rank) })),
      h('span', { class: `badge ${lw.result === 'promoted' ? 'tier-gold' : lw.result === 'demoted' ? 'tier-bronze' : 'tier-silver'}` }, t(`league.${lw.result}`)));
  }

  function drawDay(r) {
    if (!r.rows.length) return [h('div', { class: 'card center muted' }, t('league.todayEmpty'))];
    const out = [h('div', { class: 'list' }, r.rows.map((x) => row(x, fmtClock(x.timeMs))))];
    if (r.me && !r.rows.some((x) => x.me)) out.push(h('div', { class: 'list' }, row({ ...r.me, name: state.user?.name || '', me: true }, fmtClock(r.me.timeMs))));
    return out;
  }

  async function load() {
    if (!state.user) {
      body.replaceChildren(cta());
      return;
    }
    body.replaceChildren(h('div', { class: 'skeleton' }));
    try {
      const r = await api('GET', tab === 'mine' ? '/api/leaderboard?scope=league' : `/api/leaderboard?scope=day&kind=${tab}`);
      if (!dead) body.replaceChildren(...(tab === 'mine' ? drawLeague(r) : drawDay(r)));
    } catch (err) {
      if (!dead) body.replaceChildren(h('div', { class: 'card center muted' }, err instanceof ApiError && err.code === 'offline' ? t('common.offline') : t('common.error')));
    }
  }

  drawTabs();
  load();
  return { el: h('div', { class: 'stack' }, h('h2', null, t('nav.league')), seg, body), destroy() { dead = true; } };
}
