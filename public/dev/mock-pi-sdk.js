// Development stand-in for https://sdk.minepi.com/pi-sdk.js. Served only when the server runs with MOCK_PI=1.
// It talks to the in-process mock of the Pi Platform API under /dev/mock/v2 and shows a tiny "Pi Browser" payment dialog.
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  let uid = q.get('mockuser');
  try {
    uid = uid || localStorage.getItem('gl:mockuser');
  } catch { /* ignore */ }
  uid = String(uid || 'demo_pioneer').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30) || 'demo_pioneer';
  try {
    localStorage.setItem('gl:mockuser', uid);
  } catch { /* ignore */ }

  const call = async (method, path, body) => {
    const res = await fetch(`/dev/mock/v2${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return res.json();
  };

  function confirmDialog(amount, memo) {
    return new Promise((resolve) => {
      const done = (ok) => { overlay.remove(); resolve(ok); };
      const text = (tag, cls, s) => { const e = document.createElement(tag); if (cls) e.className = cls; e.textContent = s; return e; };
      const pay = text('button', 'btn primary', `Pay ${amount} Pi`);
      const no = text('button', 'btn', 'Cancel');
      pay.id = 'mock-pay';
      pay.onclick = () => done(true);
      no.onclick = () => done(false);
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.append(pay, no);
      sheet.append(text('h2', '', 'Pi Browser (simulated)'), text('p', 'muted', memo), text('p', 'result-points', `${amount} Pi`), actions);
      const overlay = document.createElement('div');
      overlay.className = 'overlay';
      overlay.append(sheet);
      document.body.append(overlay);
    });
  }

  window.Pi = {
    init() {},
    async authenticate() {
      return { accessToken: `mock.${uid}.${uid}`, user: { uid, username: uid } };
    },
    createPayment(data, cb) {
      (async () => {
        const made = await call('POST', '/_dev/payments', { uid, amount: data.amount, memo: data.memo, metadata: data.metadata });
        cb.onReadyForServerApproval(made.identifier);
        for (let i = 0; i < 50; i++) {
          const p = await call('GET', `/_dev/payments/${made.identifier}`);
          if (p.status?.developer_approved) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        if (!(await confirmDialog(data.amount, data.memo))) {
          await call('POST', `/_dev/payments/${made.identifier}/user-cancel`, {});
          return cb.onCancel(made.identifier);
        }
        const paid = await call('POST', `/_dev/payments/${made.identifier}/pay`, {});
        return cb.onReadyForServerCompletion(made.identifier, paid.transaction.txid);
      })().catch((err) => cb.onError(err, null));
    },
  };
})();
