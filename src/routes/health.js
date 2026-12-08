// /health (liveness فوري) و/ready (تحقق IMDb مخزّن 30s) و/metrics.
import { SINGLE_RATING_QUERY } from '../imdb/queries.js';
import { NO_STORE } from './common.js';

const READY_ID = 'tt0111161';
const READY_TTL_MS = 30_000;

export function createHealthHandlers({ config, services, metrics, startedAt, now = Date.now }) {
  let ready = null;

  function health() {
    return {
      status: 200,
      body: {
        ok: true,
        service: config.service,
        version: config.version,
        uptimeSec: Math.round((now() - startedAt) / 1000),
      },
      cacheControl: NO_STORE,
      cacheStatus: 'BYPASS',
    };
  }

  async function readiness() {
    const t = now();
    if (!ready || t - ready.at > READY_TTL_MS) {
      const began = t;
      try {
        const result = await services.client.request(SINGLE_RATING_QUERY, { id: READY_ID }, { timeoutMs: 4000, label: 'ready' });
        ready = {
          at: t,
          ok: typeof result.data?.data?.title?.ratingsSummary?.aggregateRating === 'number',
          ms: now() - began,
          host: result.host,
        };
      } catch (err) {
        ready = { at: t, ok: false, ms: now() - began, error: err?.classification || 'upstream_error' };
      }
    }
    const upstream = ready.ok
      ? { ok: true, ms: ready.ms, host: ready.host }
      : { ok: false, ms: ready.ms, error: ready.error };
    return {
      status: ready.ok ? 200 : 503,
      body: { ok: ready.ok, upstream, checkedAt: new Date(ready.at).toISOString() },
      cacheControl: NO_STORE,
      cacheStatus: 'BYPASS',
    };
  }

  function metricsHandler() {
    return {
      status: 200,
      body: metrics.render(),
      contentType: 'text/plain; version=0.0.4; charset=utf-8',
      cacheControl: NO_STORE,
      cacheStatus: 'BYPASS',
      compress: false,
    };
  }

  return { health, readiness, metrics: metricsHandler };
}
