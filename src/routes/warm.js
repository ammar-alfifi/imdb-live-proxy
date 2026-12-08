// POST /warm — تسخين متعمّد للتقييمات وفهارس المسلسلات (Phase 7).
import { HttpError } from '../http/errors.js';
import { parseIdList } from '../http/validate.js';
import { mapLimit } from './common.js';

export function createWarmHandler({ config, services, now = Date.now }) {
  function listFrom(value, name) {
    if (value === undefined) return [];
    const raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : null;
    const parsed = parseIdList(raw, { max: config.maxBatchIds });
    if (!parsed.ok) throw new HttpError(400, parsed.error, { details: { field: name } });
    return parsed.ids;
  }

  return async function warm(ctx) {
    const ratingIds = listFrom(ctx.body?.ids, 'ids');
    const seriesIds = listFrom(ctx.body?.series, 'series');
    if (ratingIds.length + seriesIds.length === 0) throw new HttpError(400, 'missing_ids');
    const began = now();
    const [ratings, series] = await Promise.all([
      services.rating.getMany(ratingIds, { signal: ctx.signal }),
      mapLimit(seriesIds, 4, async (id) => {
        try {
          const loaded = await services.series.getSeries(id, { signal: ctx.signal });
          return { id, ok: true, episodes: loaded.value.episodes.length, complete: loaded.value.complete };
        } catch (err) {
          return { id, ok: false, error: err?.classification || 'upstream_error' };
        }
      }),
    ]);
    return {
      status: 200,
      body: {
        ok: true,
        warmed: { ratings: ratings.length, series: series.length },
        ratings: ratings.map((r) => ({ id: r.id, ok: Boolean(r.ok), rating: r.rating ?? null, ...(r.error ? { error: r.error } : {}) })),
        series,
        ms: now() - began,
      },
      cacheControl: 'no-store',
      cacheStatus: 'BYPASS',
    };
  };
}
