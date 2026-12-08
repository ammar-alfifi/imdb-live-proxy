// تنسيق السياسة المحيطة بالكاش: miss ⇒ singleflight، stale ⇒ إعادة تحقق خلفية،
// فشل IMDb مع وجود نسخة قديمة ⇒ stale-if-error بدل 502.
export function createLoader({ store, singleflight, metrics, logger, now = Date.now }) {
  const revalidating = new Set();

  function revalidate(key, policy, fetcher) {
    if (revalidating.has(key) || singleflight.has(key)) return;
    revalidating.add(key);
    metrics.inc('cache_revalidations_total');
    singleflight
      .run(key, async () => {
        const value = await fetcher();
        const current = store.peek(key, now())?.entry.value;
        return store.set(key, policy.merge ? policy.merge(current, value) : value, { ...policy, now: now() });
      })
      .catch((err) => logger.warn({ key, error: err?.classification || err?.message }, 'background revalidation failed'))
      .finally(() => revalidating.delete(key));
  }

  /**
   * @returns {Promise<{value:any, cached:boolean, age:number, stale:boolean, etag:string}>}
   */
  async function load(key, policy, fetcher, { allowStale = true, force = false } = {}) {
    const hit = force ? null : store.get(key, now());
    if (hit?.status === 'fresh') {
      metrics.inc('cache_hits_total');
      return { value: hit.entry.value, cached: true, age: hit.age, stale: false, etag: hit.entry.etag };
    }
    if (hit?.status === 'stale' && allowStale) {
      metrics.inc('cache_stale_total');
      revalidate(key, policy, fetcher);
      return { value: hit.entry.value, cached: true, age: hit.age, stale: true, etag: hit.entry.etag };
    }
    metrics.inc('cache_misses_total');
    try {
      const entry = await singleflight.run(key, async () => {
        const value = await fetcher();
        const current = store.peek(key, now())?.entry.value;
        return store.set(key, policy.merge ? policy.merge(current, value) : value, { ...policy, now: now() });
      });
      return { value: entry.value, cached: false, age: 0, stale: false, etag: entry.etag };
    } catch (err) {
      const stale = store.get(key, now());
      if (stale && stale.status !== 'fresh') {
        metrics.inc('cache_stale_errors_total');
        logger.warn({ key, error: err?.classification || err?.message }, 'serving stale after upstream failure');
        return { value: stale.entry.value, cached: true, age: stale.age, stale: true, etag: stale.entry.etag };
      }
      throw err;
    }
  }

  return { load, revalidate };
}
