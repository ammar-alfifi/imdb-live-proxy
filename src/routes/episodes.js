// /episode/:series/:season/:episode و/season/:series/:season — يُخدمان من فهرس واحد.
import { HttpError } from '../http/errors.js';
import { isId, parseSeason, parseEpisode } from '../http/validate.js';
import { seriesCacheControl, cacheMeta, NO_STORE } from './common.js';

export function createEpisodeHandlers({ config, services, now = Date.now }) {
  const cacheControl = seriesCacheControl(config);

  function requireIds(ctx) {
    const seriesId = ctx.params.series;
    if (!isId(seriesId)) throw new HttpError(400, 'invalid_series_id', { details: { seriesId } });
    const season = parseSeason(ctx.params.s);
    if (season === null) throw new HttpError(400, 'invalid_season', { details: { season: ctx.params.s } });
    return { seriesId, season };
  }

  async function episode(ctx) {
    const { seriesId, season } = requireIds(ctx);
    const episode = parseEpisode(ctx.params.e);
    if (episode === null) throw new HttpError(400, 'invalid_episode', { details: { episode: ctx.params.e } });
    const began = now();
    const { found, loaded } = await services.series.getEpisode(seriesId, season, episode, { signal: ctx.signal });
    const ms = now() - began;
    const meta = cacheMeta(loaded, { upstreamMs: ms });
    const id = `${seriesId}:${season}:${episode}`;
    if (!found) {
      return {
        status: 404,
        body: {
          ok: false,
          id,
          resolvedId: null,
          rating: null,
          votes: null,
          source: 'imdb-graphql',
          reason: 'episode_not_found',
          seriesId,
          season,
          episode,
          ms,
          cached: Boolean(loaded.cached),
          age: Math.floor(loaded.age / 1000),
        },
        cacheControl: NO_STORE,
        cacheStatus: meta.cacheStatus,
        age: meta.age,
      };
    }
    const ok = found.rating != null;
    const body = {
      ok,
      id,
      resolvedId: found.resolvedId,
      rating: found.rating,
      votes: found.votes,
      source: 'imdb-graphql',
      seriesId,
      season,
      episode,
      ms,
      cached: Boolean(loaded.cached),
      age: Math.floor(loaded.age / 1000),
    };
    if (!ok) body.reason = 'episode_unrated';
    return {
      status: ok ? 200 : 404,
      body,
      cacheControl: ok ? cacheControl : NO_STORE,
      cacheStatus: meta.cacheStatus,
      age: meta.age,
      upstreamMs: meta.upstreamMs,
      // التمثيل يخص حلقة بعينها؛ لا يجوز أن يحمل ETag فهرس المسلسل المشترك.
      etagSeed: `${meta.etagSeed ?? ''}|episode:${seriesId}:${season}:${episode}`,
    };
  }

  async function seasonHandler(ctx) {
    const { seriesId, season } = requireIds(ctx);
    const began = now();
    const { episodes, loaded } = await services.series.getSeason(seriesId, season, { signal: ctx.signal });
    const ms = now() - began;
    const meta = cacheMeta(loaded, { upstreamMs: ms });
    const body = {
      ok: episodes.length > 0,
      seriesId,
      season,
      episodes,
      count: episodes.length,
      ms,
      cached: Boolean(loaded.cached),
      age: Math.floor(loaded.age / 1000),
      complete: loaded.value.complete,
    };
    if (episodes.length === 0) body.reason = 'season_not_found';
    return {
      status: episodes.length > 0 ? 200 : 404,
      body,
      cacheControl: episodes.length > 0 ? cacheControl : NO_STORE,
      cacheStatus: meta.cacheStatus,
      age: meta.age,
      upstreamMs: meta.upstreamMs,
      // التمثيل يخص موسماً بعينه؛ لا يجوز أن يحمل ETag فهرس المسلسل المشترك.
      etagSeed: `${meta.etagSeed ?? ''}|season:${seriesId}:${season}`,
    };
  }

  return { episode, season: seasonHandler };
}
