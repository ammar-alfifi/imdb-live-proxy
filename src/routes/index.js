// جدول المسارات: تُبنى المعالجات مرة واحدة عند الإقلاع.
import { createHealthHandlers } from './health.js';
import { createRatingHandlers } from './rating.js';
import { createEpisodeHandlers } from './episodes.js';
import { createSeriesHandlers } from './series.js';
import { createWarmHandler } from './warm.js';

export function buildRoutes({ config, services, metrics, startedAt, now = Date.now }) {
  const health = createHealthHandlers({ config, services, metrics, startedAt, now });
  const rating = createRatingHandlers({ config, services, now });
  const episodes = createEpisodeHandlers({ config, services, now });
  const series = createSeriesHandlers({ config, services, now });
  const warm = createWarmHandler({ config, services, now });

  return [
    { name: 'health', path: '/health', methods: ['GET'], handler: () => health.health() },
    { name: 'ready', path: '/ready', methods: ['GET'], handler: () => health.readiness() },
    { name: 'metrics', path: '/metrics', methods: ['GET'], handler: () => health.metrics() },
    { name: 'verify', path: '/verify/:id', methods: ['GET'], handler: rating.verify },
    { name: 'rating', path: '/rating/:id', methods: ['GET'], handler: rating.single },
    { name: 'ratings', path: '/ratings', methods: ['GET', 'POST'], handler: rating.batch },
    { name: 'episode', path: '/episode/:series/:s/:e', methods: ['GET'], handler: episodes.episode },
    { name: 'season', path: '/season/:series/:s', methods: ['GET'], handler: episodes.season },
    { name: 'series', path: '/series/:id', methods: ['GET'], handler: series.series },
    { name: 'seasons', path: '/seasons', methods: ['GET'], handler: series.seasons },
    { name: 'warm', path: '/warm', methods: ['POST'], handler: warm },
  ];
}
