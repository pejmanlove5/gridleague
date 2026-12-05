import { h } from './h.js';
import { t } from './i18n.js';
import { hasPi, signIn } from './pi.js';
import { state } from './state.js';
import { modal, toast } from './ui.js';

/** True when the player has a session. Starts the Pi sign-in (or explains why it cannot) when they do not. */
export async function ensureSignedIn() {
  if (state.user) return true;
  if (!hasPi()) {
    modal({
      title: t('auth.needPi.title'),
      body: h('p', { class: 'muted' }, t('auth.needPi.body')),
      actions: [{ label: t('common.close'), primary: true }],
    });
    return false;
  }
  try {
    await signIn();
    return true;
  } catch {
    toast(t('auth.failed'), 'bad');
    return false;
  }
}
