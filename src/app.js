// تركيب الوسيط: عميل IMDb + كاش + دمج + مسارات + طبقة HTTP (قابل للاختبار بحقن fetch).
import { loadConfig } from './config.js';
import { createLogger } from './observability/logger.js';
import { createMetrics } from './observability/metrics.js';
import { createImdbClient } from './imdb/client.js';
import { CacheStore } from './cache/store.js';
import { createLoader } from './cache/loader.js';
import { SingleFlight } from './coalesce/singleflight.js';
import { Batcher } from './coalesce/batcher.js';
import { createRatingService } from './imdb/rating.js';
import { createSeriesService } from './imdb/series.js';
import { createRouter } from './http/router.js';
import { createResponder } from './http/respond.js';
import { createRateLimiter } from './http/ratelimit.js';
import { createRequestHandler } from './http/handler.js';
import { buildRoutes } from './routes/index.js';

export function createApp({ config = loadConfig(), fetchImpl = fetch, logger, now = Date.now, startedAt = now() } = {}) {
  const metrics = createMetrics({ now });
  const log = logger ?? createLogger({ logLevel: config.logLevel, service: config.service, now });
  const client = createImdbClient(config, { fetchImpl, metrics, logger: log, now });
  const store = new CacheStore({ maxEntries: config.cacheMaxEntries, maxBytes: config.cacheMaxBytes });
  const singleflight = new SingleFlight();
  const loader = createLoader({ store, singleflight, metrics, logger: log, now });

  let rating = null;
  const batcher = new Batcher({
    handler: (ids) => rating.fetchBatch(ids),
    windowMs: config.batchWindowMs,
    max: config.batchMax,
  });
  rating = createRatingService({ config, client, store, loader, batcher, metrics, logger: log, now });
  const series = createSeriesService({ config, client, store, loader, singleflight, metrics, logger: log, now });
  const services = { client, store, rating, series, batcher, singleflight };

  const limiter = createRateLimiter({ perMin: config.rateLimitPerMin, now });
  const respond = createResponder({ config, metrics });
  const router = createRouter(buildRoutes({ config, services, metrics, startedAt, now }));
  const requestHandler = createRequestHandler({ config, router, respond, limiter, metrics, logger: log, now });

  metrics.registerGauge(() => ({
    cache_entries: store.lru.size,
    cache_bytes: store.lru.bytes,
    inflight_requests: requestHandler.inflight(),
    rate_limit_buckets: limiter.size(),
    singleflight_inflight: singleflight.size,
  }));

  async function close() {
    try {
      await batcher.drain();
    } catch {
      /* لا شيء */
    }
  }

  return {
    handler: requestHandler.onRequest,
    config,
    services,
    metrics,
    logger: log,
    router,
    close,
    startedAt,
  };
}
