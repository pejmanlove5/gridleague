import { loadMe } from '../api.js';
import { h } from '../h.js';
import { icon } from '../icons.js';
import { fmt, t } from '../i18n.js';
import { pay } from '../pi.js';
import { ensureSignedIn } from '../session.js';
import { state, subscribe } from '../state.js';
import { applyTheme, toast } from '../ui.js';

const ICON = { shield: 'shield', hints5: 'bulb', theme_aurora: 'palette', theme_sunset: 'palette', theme_paper: 'palette', supporter: 'star' };

export function shopView() {
  const el = h('div', { class: 'stack' });
  let busy = false;

  async function buy(item, btn) {
    if (busy || !(await ensureSignedIn())) return;
    busy = true;
    btn.disabled = true;
    const memo = `${state.cfg.appName}: ${t(`store.item.${item.id}`)}`;
    const out = await pay(item, memo);
    busy = false;
    if (out.status === 'completed') {
      toast(t('store.thanks'), 'good');
      await loadMe().catch(() => {});
      applyTheme(state.user?.theme);
    } else if (out.status === 'cancelled') toast(t('store.cancelled'));
    else toast(t('store.failed'), 'bad');
    render();
  }

  function card(item) {
    const u = state.user;
    const owned = (item.kind === 'theme' && u?.ownedThemes.includes(item.theme)) || (item.id === 'supporter' && u?.supporter);
    const full = item.id === 'shield' && u && u.shields >= state.cfg.maxShields;
    const btn = h('button', { type: 'button', class: `btn small ${owned || full ? '' : 'primary'}`, disabled: owned || full }, owned ? t('store.owned') : full ? t('store.max') : t('store.buy', { price: fmt(item.amount) }));
    btn.addEventListener('click', () => buy(item, btn));
    return h(
      'div',
      { class: 'card shop-item' },
      h('div', { class: 'shop-ico' }, icon(ICON[item.id] || 'star')),
      h('div', { class: 'grow' }, h('h3', null, t(`store.item.${item.id}`)), h('p', { class: 'muted small' }, t(`store.desc.${item.id}`))),
      btn,
    );
  }

  function render() {
    el.replaceChildren(h('h2', null, t('store.title')), h('p', { class: 'muted' }, t('store.intro')), ...state.cfg.catalog.map(card));
  }

  const unsub = subscribe(() => {
    if (!busy) render();
  });
  render();
  return { el, destroy: unsub };
}
