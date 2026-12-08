// token bucket لكل IP + عدّاد تزامن عام.
export function createRateLimiter({ perMin = 60, now = Date.now, sweepEveryMs = 60_000, idleMs = 120_000 } = {}) {
  const buckets = new Map();
  let lastSweep = now();

  function sweep(t) {
    if (t - lastSweep < sweepEveryMs) return;
    for (const [key, bucket] of buckets) if (t - bucket.updated > idleMs) buckets.delete(key);
    lastSweep = t;
  }

  function take(key) {
    if (perMin <= 0) return { allowed: true, remaining: Number.POSITIVE_INFINITY };
    const t = now();
    sweep(t);
    const refillPerMs = perMin / 60_000;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { tokens: perMin - 1, updated: t };
      buckets.set(key, bucket);
      return { allowed: true, remaining: Math.floor(bucket.tokens) };
    }
    bucket.tokens = Math.min(perMin, bucket.tokens + (t - bucket.updated) * refillPerMs);
    bucket.updated = t;
    if (bucket.tokens < 1) {
      return {
        allowed: false,
        remaining: 0,
        retryAfter: Math.max(1, Math.ceil((1 - bucket.tokens) / refillPerMs / 1000)),
      };
    }
    bucket.tokens -= 1;
    return { allowed: true, remaining: Math.floor(bucket.tokens) };
  }

  return { take, size: () => buckets.size, reset: () => buckets.clear() };
}
