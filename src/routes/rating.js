// /rating/:id (معرّف واحد) و/ratings (دفعة حتى 100) — GET وPOST.
import { HttpError } from '../http/errors.js';
import { isId, parseIdList } from '../http/validate.js';
import { ratingCacheControl, NO_STORE } from './common.js';

export function createRatingHandlers({ config, services, now = Date.now }) {
  const cacheControl = ratingCacheControl(config);

  async function single(ctx) {
    const id = ctx.params.id;
    if (!isId(id)) throw new HttpError(400, 'invalid_id', { details: { id } });
    const began = now();
    const result = await services.rating.get(id, { signal: ctx.signal });
    const ms = now() - began;
    const status = result.ok ? 200 : result.error === 'not_found' ? 404 : 502;
    const body = {
      ok: Boolean(result.ok),
      id,
      rating: result.rating ?? null,
      votes: result.votes ?? null,
      source: result.source ?? 'imdb-graphql',
      ms,
      cached: Boolean(result.cached),
      age: Math.floor((result.age ?? 0) / 1000),
    };
    if (!result.ok) body.error = result.error ?? 'upstream_error';
    return {
      status,
      body,
      cacheControl: result.ok ? cacheControl : NO_STORE,
      cacheStatus: result.stale ? 'STALE' : result.cached ? 'HIT' : 'MISS',
      age: result.ok ? (result.age ?? 0) / 1000 : 0,
      upstreamMs: result.cached ? 0 : ms,
      etagSeed: result.etag,
    };
  }

  function idsFrom(ctx) {
    let raw = null;
    if (ctx.method === 'POST') {
      const value = ctx.body?.ids;
      raw = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : null;
    } else {
      raw = ctx.query.get('ids');
    }
    const parsed = parseIdList(raw, { max: config.maxBatchIds });
    if (!parsed.ok) {
      throw new HttpError(400, parsed.error, { details: parsed.id ? { id: parsed.id } : parsed.max ? { max: parsed.max } : undefined });
    }
    return parsed.ids;
  }

  async function batch(ctx) {
    const ids = idsFrom(ctx);
    const began = now();
    const results = await services.rating.getMany(ids, { signal: ctx.signal });
    const ms = now() - began;
    const anyOk = results.some((r) => r.ok);
    const anyUpstream = results.some((r) => !r.ok && r.error !== 'not_found');
    const status = anyUpstream ? 502 : anyOk ? 200 : 404;
    const body = {
      ok: anyOk && !anyUpstream,
      results: results.map((r) => ({
        id: r.id,
        ok: Boolean(r.ok),
        rating: r.rating ?? null,
        votes: r.votes ?? null,
        ...(r.error ? { error: r.error } : {}),
      })),
      batchSize: ids.length,
      ms,
      cached: results.every((r) => r.cached),
    };
    return {
      status,
      body,
      cacheControl: anyUpstream ? NO_STORE : cacheControl,
      cacheStatus: results.every((r) => r.cached) ? 'HIT' : 'MISS',
    };
  }

  async function verify(ctx) {
    const id = ctx.params.id;
    if (!isId(id)) throw new HttpError(400, 'invalid_id', { details: { id } });
    const began = now();
    const result = await services.rating.get(id, { signal: ctx.signal });
    const ms = now() - began;
    const reachable = result.ok || result.error === 'not_found';
    const status = result.ok ? 200 : result.error === 'not_found' ? 404 : 502;
    const body = {
      reachable,
      host: 'render',
      ok: Boolean(result.ok),
      id,
      rating: result.rating ?? null,
      votes: result.votes ?? null,
      source: result.source ?? 'imdb-graphql',
      ms,
      cached: Boolean(result.cached),
      age: Math.floor((result.age ?? 0) / 1000),
    };
    if (!result.ok) body.error = result.error ?? 'upstream_error';
    return {
      status,
      body,
      cacheControl: NO_STORE,
      cacheStatus: result.stale ? 'STALE' : result.cached ? 'HIT' : 'MISS',
      age: (result.age ?? 0) / 1000,
      upstreamMs: result.cached ? 0 : ms,
      etagSeed: result.etag,
    };
  }

  return { single, batch, verify };
}
