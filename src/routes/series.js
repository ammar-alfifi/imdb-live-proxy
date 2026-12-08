// /series/:id (كل الحلقات والمواسم بنداء IMDb واحد) و/seasons?ids=…
import { HttpError } from '../http/errors.js';
import { isId, parseIdList } from '../http/validate.js';
import { seriesCacheControl, cacheMeta, mapLimit } from './common.js';

export function createSeriesHandlers({ config, services, now = Date.now }) {
  const cacheControl = seriesCacheControl(config);

  function requireId(ctx) {
    const id = ctx.params.id;
    if (!isId(id)) throw new HttpError(400, 'invalid_id', { details: { id } });
    return id;
  }

  async function series(ctx) {
    const id = requireId(ctx);
    const began = now();
    const loaded = await services.series.getSeries(id, { signal: ctx.signal });
    const value = loaded.value;
    const ms = now() - began;
    const meta = cacheMeta(loaded, { upstreamMs: ms });
    return {
      status: 200,
      body: {
        ok: true,
        id,
        rating: value.rating,
        votes: value.votes,
        seasons: services.series.seasonsSummary(value),
        episodeCount: value.episodes.length,
        episodes: value.episodes,
        specials: value.specials,
        complete: value.complete,
        truncated: Boolean(value.truncated),
        ms,
        cached: Boolean(loaded.cached),
        age: Math.floor(loaded.age / 1000),
      },
      cacheControl,
      cacheStatus: meta.cacheStatus,
      age: meta.age,
      upstreamMs: meta.upstreamMs,
      etagSeed: meta.etagSeed,
    };
  }

  async function seasons(ctx) {
    const parsed = parseIdList(ctx.query.get('ids'), { max: config.maxBatchIds });
    if (!parsed.ok) throw new HttpError(400, parsed.error, { details: parsed.id ? { id: parsed.id } : undefined });
    const began = now();
    const results = await mapLimit(parsed.ids, 4, async (id) => {
      try {
        const loaded = await services.series.getSeries(id, { signal: ctx.signal });
        const value = loaded.value;
        return {
          ok: true,
          id,
          rating: value.rating,
          votes: value.votes,
          seasons: services.series.seasonsSummary(value),
          episodeCount: value.episodes.length,
          complete: value.complete,
          cached: Boolean(loaded.cached),
          age: Math.floor(loaded.age / 1000),
        };
      } catch (err) {
        return { ok: false, id, error: err?.classification || 'upstream_error' };
      }
    });
    return {
      status: 200,
      body: { ok: true, results, batchSize: parsed.ids.length, ms: now() - began },
      cacheControl,
      cacheStatus: results.every((r) => r.cached) ? 'HIT' : 'MISS',
    };
  }

  return { series, seasons };
}
