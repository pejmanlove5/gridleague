import { api, setToken } from '../api.js';
import { h } from '../h.js';
import { icon } from '../icons.js';
import { LANGS, fmt, lang, setLang, t } from '../i18n.js';
import { ensureSignedIn } from '../session.js';
import { patch, state } from '../state.js';
import { applyTheme, confirmDialog, share, tierBadge, toast } from '../ui.js';

const TIERS = ['bronze', 'silver', 'gold', 'sapphire', 'diamond'];
const FREE = ['default', 'light', 'contrast'];
const PAID = ['aurora', 'sunset', 'paper'];

export function profileView() {
  const el = h('div', { class: 'stack' });

  async function save(patchBody) {
    try {
      const r = await api('POST', '/api/settings', patchBody);
      patch({ user: r.user });
      return r.user;
    } catch {
      toast(t('common.error'), 'bad');
      return null;
    }
  }

  function signedOut() {
    return [
      h('h2', null, t('me.title')),
      h('div', { class: 'card center stack' },
        h('p', { class: 'muted' }, t('league.signIn')),
        h('button', { type: 'button', class: 'btn primary', onclick: async () => { if (await ensureSignedIn()) render(); } }, icon('bolt'), t('auth.signIn'))),
      settingsCard(null),
      footer(),
    ];
  }

  function settingsCard(u) {
    const langSel = h('select', { id: 'lang', 'aria-label': t('me.language'), onchange: async (e) => {
      const code = e.target.value;
      if (u) await save({ lang: code });
      await setLang(code);
      window.dispatchEvent(new Event('gl:relang'));
    } }, Object.entries(LANGS).map(([code, name]) => h('option', { value: code, selected: code === lang }, name)));
    const owned = new Set(u?.ownedThemes || []);
    const current = u?.theme || document.documentElement.dataset.theme || 'default';
    const themeSel = h('select', { id: 'theme', 'aria-label': t('me.theme'), onchange: async (e) => {
      const name = e.target.value;
      if (u && !(await save({ theme: name }))) return;
      applyTheme(name);
    } }, [...FREE, ...PAID].map((name) => {
      const locked = PAID.includes(name) && !owned.has(name);
      return h('option', { value: name, disabled: locked, selected: name === current }, `${t(`theme.${name}`)}${locked ? ' 🔒' : ''}`);
    }));
    const toggle = (id, label, checked, onChange) =>
      h('label', { class: 'field', for: id }, h('span', null, label),
        h('input', { id, type: 'checkbox', role: 'switch', class: 'switch', checked, onchange: (e) => onChange(e.target.checked) }));
    return h('div', { class: 'card' },
      h('h2', null, t('me.settings')),
      h('div', { class: 'field' }, h('label', { for: 'lang' }, t('me.language')), langSel),
      h('div', { class: 'field' }, h('label', { for: 'theme' }, t('me.theme')), themeSel),
      u && state.cfg.notifications ? toggle('notify', t('me.notify'), u.notify, (v) => save({ notify: v })) : null,
      u ? toggle('anon', t('me.hide'), u.anon, (v) => save({ anon: v })) : null,
    );
  }

  function footer() {
    return h('div', { class: 'stack' },
      h('div', { class: 'row-flex' },
        h('a', { class: 'btn ghost small', href: 'privacy.html' }, t('me.privacy')),
        h('a', { class: 'btn ghost small', href: 'terms.html' }, t('me.terms'))),
      h('p', { class: 'muted small center' }, t('about.credit')),
      h('p', { class: 'muted small center' }, `${state.cfg.appName} v${state.cfg.version}`));
  }

  function signedIn() {
    const u = state.user;
    const link = `${state.cfg.publicUrl || location.origin}/?ref=${u.refCode}`;
    const stat = (label, value) => h('div', { class: 'stat' }, h('b', null, fmt(value)), h('span', { class: 'muted small' }, label));
    return [
      h('div', { class: 'card row-flex' },
        h('div', { class: 'shop-ico' }, icon('user')),
        h('div', { class: 'grow' }, h('h2', null, u.name, u.supporter ? [' ', icon('star')] : null), h('p', { class: 'muted small' }, t('home.streakDays', { n: fmt(u.streak) }))),
        tierBadge(TIERS[u.tier] || 'bronze')),
      h('div', { class: 'stats' },
        stat(t('me.solved'), u.solvedTotal), stat(t('me.points'), u.pointsTotal),
        stat(t('me.best'), u.bestStreak), stat(t('me.invited'), u.invited)),
      h('div', { class: 'card stack' },
        h('h2', null, t('me.invite')),
        h('p', { class: 'muted small' }, t('me.inviteText')),
        h('span', { class: 'code' }, link),
        h('button', { type: 'button', class: 'btn primary block', onclick: async () => {
          const out = await share(t('me.shareText', { app: state.cfg.appName }), link);
          if (out === 'copied') toast(t('common.copied'), 'good');
        } }, icon('share'), t('me.copyLink'))),
      settingsCard(u),
      footer(),
      h('button', { type: 'button', class: 'btn danger block', onclick: async () => {
        if (!(await confirmDialog(t('me.deleteTitle'), t('me.deleteText'), t('me.deleteDo'), true))) return;
        try {
          await api('POST', '/api/account/delete', { confirm: true });
          setToken(null);
          patch({ user: null, today: null, league: null, lastWeek: null });
          toast(t('me.deleted'));
          render();
        } catch {
          toast(t('common.error'), 'bad');
        }
      } }, t('me.delete')),
    ];
  }

  function render() {
    el.replaceChildren(...(state.user ? [h('h2', null, t('me.title')), ...signedIn()] : signedOut()));
  }
  render();
  return { el, destroy() {} };
}
