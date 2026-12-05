/**
 * Minimal client for the Pi Platform API.
 *  - user calls use the Pi user's access token:  Authorization: Bearer <accessToken>
 *  - app calls use the Server API Key:           Authorization: Key <PI_API_KEY>
 * Docs: https://developers.minepi.com/docs/api-reference/PlatformAPI
 */
export class PiApiError extends Error {
  constructor(status, body) {
    super(`Pi API error ${status}`);
    this.status = status;
    this.body = body;
  }
}

export function createPiClient({ base, apiKey, fetchImpl = fetch, timeoutMs = 10_000 }) {
  const baseUrl = () => (typeof base === 'function' ? base() : base);

  async function call(method, path, { token, body } = {}) {
    const headers = { Accept: 'application/json' };
    headers.Authorization = token ? `Bearer ${token}` : `Key ${apiKey}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(baseUrl() + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      if (!res.ok) throw new PiApiError(res.status, data);
      return data;
    } catch (err) {
      if (err.name === 'AbortError') throw new PiApiError(504, 'timeout');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const id = (paymentId) => encodeURIComponent(paymentId);
  return {
    /** Verify a user's access token and read their uid / username. */
    me: (accessToken) => call('GET', '/me', { token: accessToken }),
    getPayment: (paymentId) => call('GET', `/payments/${id(paymentId)}`),
    approve: (paymentId) => call('POST', `/payments/${id(paymentId)}/approve`),
    complete: (paymentId, txid) => call('POST', `/payments/${id(paymentId)}/complete`, { body: { txid } }),
    cancel: (paymentId) => call('POST', `/payments/${id(paymentId)}/cancel`),
    /** Notification Center: notifications = [{ user_uid, title, body, subroute }] (max 256 per call). */
    notify: (notifications) => call('POST', '/in_app_notifications/notify', { body: { notifications } }),
  };
}
