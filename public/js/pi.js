import { ApiError, api, loadMe, setToken } from './api.js';
import { lang } from './i18n.js';
import { patch, store } from './state.js';

export const hasPi = () => typeof window.Pi !== 'undefined';

/** Resolves when the Pi SDK script has loaded (or failed / timed out, e.g. outside Pi Browser). */
export function sdkReady(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (hasPi()) return resolve(true);
    const el = document.getElementById('pi-sdk');
    if (!el) return resolve(false);
    el.addEventListener('load', () => resolve(hasPi()));
    el.addEventListener('error', () => resolve(false));
    setTimeout(() => resolve(hasPi()), timeoutMs);
  });
}

export function initPi(cfg) {
  if (!hasPi()) return false;
  try {
    window.Pi.init({ version: '2.0', sandbox: !!cfg.sandbox });
    patch({ piReady: true });
    return true;
  } catch (err) {
    console.warn('Pi.init failed', err);
    return false;
  }
}

const incomplete = [];

async function settleIncomplete() {
  for (const id of incomplete.splice(0)) {
    try {
      await api('POST', '/api/payments/incomplete', { paymentId: id });
    } catch {
      /* it will be offered again on the next sign-in */
    }
  }
}

let inFlight = null;

/** Pi.authenticate -> our server verifies the access token with Pi and returns a session. */
export function signIn() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    if (!hasPi()) throw new ApiError(0, 'no_pi');
    const auth = await window.Pi.authenticate(['username', 'payments'], (payment) => {
      if (payment?.identifier) incomplete.push(payment.identifier);
    });
    const ref = (() => {
      try {
        return sessionStorage.getItem('gl:ref') || undefined;
      } catch {
        return undefined;
      }
    })();
    const res = await api('POST', '/api/auth', { accessToken: auth.accessToken, lang, ref });
    setToken(res.token);
    patch({ user: res.user });
    await settleIncomplete();
    await loadMe();
    return res.user;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Start a user-to-app payment. Resolves { status: 'completed' | 'cancelled' | 'error', code? }. */
export function pay(item, memo) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    try {
      window.Pi.createPayment(
        { amount: item.amount, memo, metadata: { product: item.id } },
        {
          onReadyForServerApproval: (paymentId) => {
            api('POST', '/api/payments/approve', { paymentId }).catch((e) => done({ status: 'error', code: e.code }));
          },
          onReadyForServerCompletion: (paymentId, txid) => {
            api('POST', '/api/payments/complete', { paymentId, txid })
              .then((r) => {
                patch({ user: r.user });
                done({ status: 'completed' });
              })
              .catch((e) => done({ status: 'error', code: e.code }));
          },
          onCancel: (paymentId) => {
            api('POST', '/api/payments/cancel', { paymentId }).catch(() => {});
            done({ status: 'cancelled' });
          },
          onError: (error) => done({ status: 'error', code: String(error?.message || error) }),
        },
      );
    } catch (err) {
      done({ status: 'error', code: String(err?.message || err) });
    }
  });
}

export const rememberReferral = () => {
  const ref = new URLSearchParams(location.search).get('ref');
  if (ref && /^[a-z0-9]{7}$/.test(ref)) {
    try {
      sessionStorage.setItem('gl:ref', ref);
    } catch {
      /* ignore */
    }
    store.set('gl:ref-seen', ref);
  }
};
