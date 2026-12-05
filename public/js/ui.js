import { h } from './h.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

export function toast(message, kind = '') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  host.append(el);
  setTimeout(() => el.remove(), 3800);
}

/** Bottom sheet dialog. `actions` = [{ label, primary, danger, onClick }]. Returns close(). */
export function modal({ title, body, actions = [] }) {
  const previous = document.activeElement;
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '' });
  if (title) sheet.append(h('h2', null, title));
  if (body) sheet.append(...[].concat(body));
  const overlay = h('div', { class: 'overlay' }, sheet);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    previous?.focus?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  const bar = h('div', { class: 'actions' });
  for (const a of actions) {
    bar.append(
      h('button', {
        type: 'button',
        class: `btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}`,
        onclick: async () => {
          if (a.onClick) await a.onClick(close);
          if (!a.keepOpen) close();
        },
      }, a.label),
    );
  }
  if (actions.length) sheet.append(bar);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  (bar.querySelector('button') || sheet).focus?.();
  return close;
}

export const confirmDialog = (title, text, okLabel, danger = false) =>
  new Promise((resolve) => {
    modal({
      title,
      body: h('p', { class: 'muted' }, text),
      actions: [
        { label: okLabel, primary: !danger, danger, onClick: () => resolve(true) },
        { label: t('common.cancel'), onClick: () => resolve(false) },
      ],
    });
  });

/** Small decorative 3x3 tile used on the puzzle cards. */
export const miniGrid = (kind, on = []) => {
  const el = h('div', { class: 'mini-grid', 'aria-hidden': 'true' });
  el.style.gridTemplateColumns = 'repeat(3, 1fr)';
  for (let i = 0; i < 9; i++) el.append(h('i', { class: on.includes(i) ? 'on' : '' }));
  return el;
};

export const tierBadge = (name) => h('span', { class: `badge tier-${name}` }, icon('trophy'), t(`tier.${name}`));

/** Apply a colour theme ("default" removes the attribute) and remember it on this device. */
export function applyTheme(name) {
  const root = document.documentElement;
  if (name && name !== 'default') root.dataset.theme = name;
  else delete root.dataset.theme;
  try {
    localStorage.setItem('gl:theme', name || 'default');
  } catch { /* ignore */ }
  requestAnimationFrame(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(document.body).backgroundColor;
  });
}

export async function share(text, url) {
  try {
    if (navigator.share) {
      await navigator.share({ text, url });
      return 'shared';
    }
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelled';
  }
  try {
    await navigator.clipboard.writeText(url ? `${text} ${url}` : text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
