// دقة التقييمات: كاش مفرد + singleflight + تجميع في نداء IMDb واحد.
import { ratingBatchQuery, ratingBatchVariables } from './queries.js';
import { summaryOf } from './parse.js';

export function createRatingService({ config, client, store, loader, batcher, metrics, logger, now = Date.now }) {
  const policy = {
    ttlMs: config.ratingTtlSec * 1000,
    swrMs: config.swrSec * 1000,
    errorMs: config.staleIfErrorSec * 1000,
  };
  const negativeKey = (id) => `negative:${id}`;

  function classify(id, node) {
    const { rating, votes } = summaryOf(node);
    if (rating == null) return { ok: false, id, error: 'not_found', source: 'imdb-graphql' };
    return { ok: true, id, rating, votes, source: 'imdb-graphql' };
  }

  /** يجلِب مجموعة معرّفات (صالحة مسبقاً) في استعلام GraphQL واحد. */
  async function fetchBatch(ids, { signal } = {}) {
    metrics.inc('imdb_batches_total');
    metrics.observe('imdb_batch_size', ids.length);
    const result = await client.request(ratingBatchQuery(ids.length), ratingBatchVariables(ids), {
      timeoutMs: config.ratingTimeoutMs,
      signal,
      label: 'rating-batch',
    });
    return ids.map((id, i) => classify(id, result.data?.data?.[`t${i}`]));
  }

  async function get(id, { signal } = {}) {
    const negative = store.get(negativeKey(id), now());
    if (negative) return { ok: false, id, error: 'not_found', cached: true, age: negative.age };
    const loaded = await loader.load(`rating:${id}`, policy, () => batcher.add(id), { signal });
    if (!loaded.value.ok) {
      store.set(negativeKey(id), { id, error: 'not_found' }, { ttlMs: config.negativeTtlSec * 1000, now: now() });
    }
    return {
      ...loaded.value,
      cached: loaded.cached,
      age: loaded.age,
      stale: loaded.stale,
      etag: loaded.etag,
    };
  }

  async function getMany(ids, { signal } = {}) {
    return Promise.all(
      ids.map((id) =>
        get(id, { signal }).catch((err) => ({
          ok: false,
          id,
          error: err?.classification || 'upstream_error',
        })),
      ),
    );
  }

  return { get, getMany, fetchBatch, policy };
}
