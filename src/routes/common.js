// أدوات مشتركة للمسارات: ترويسات الكاش وحالة الكاش.
export const ratingCacheControl = (config) =>
  `public, max-age=60, s-maxage=${config.ratingTtlSec}, stale-while-revalidate=${config.swrSec}`;

export const seriesCacheControl = (config) =>
  `public, max-age=120, s-maxage=${config.seriesTtlSec}, stale-while-revalidate=${config.seriesSwrSec}`;

export const NO_STORE = 'no-store';

export function cacheMeta(loaded, { upstreamMs = 0 } = {}) {
  return {
    cacheStatus: loaded.stale ? 'STALE' : loaded.cached ? 'HIT' : 'MISS',
    age: loaded.stale || loaded.cached ? loaded.age / 1000 : 0,
    upstreamMs: loaded.cached ? 0 : upstreamMs,
    etagSeed: loaded.etag,
  };
}

/** تنفيذ متوازٍ محدود (حماية IMDb من دفع 100 مسلسل مرة واحدة). */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}
