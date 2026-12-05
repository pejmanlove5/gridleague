/** In-memory token bucket limiter. Good enough for one process; use a shared store when scaling out. */
export function createLimiter({ capacity, refillPerSec, now = Date.now }) {
  const buckets = new Map();
  return {
    take(key, cost = 1) {
      const t = now();
      let b = buckets.get(key);
      if (!b) {
        b = { tokens: capacity, t };
        buckets.set(key, b);
      }
      b.tokens = Math.min(capacity, b.tokens + ((t - b.t) / 1000) * refillPerSec);
      b.t = t;
      if (b.tokens < cost) return false;
      b.tokens -= cost;
      return true;
    },
    sweep(maxIdleMs = 10 * 60 * 1000) {
      const t = now();
      for (const [k, b] of buckets) if (t - b.t > maxIdleMs) buckets.delete(k);
    },
    size: () => buckets.size,
  };
}
