// فهرس حلقات المسلسل: نداء واحد (أو بضع صفحات) يُخدم منه /episode و/season و/series.
// الترقيم حتى النهاية + توقّف مبكر عند تجاوز الموسم المطلوب + إكمال خلفي.
import { SERIES_PAGE_QUERY } from './queries.js';
import { summaryOf } from './parse.js';
import { ImdbError } from './errors.js';
import { cloneIndex, emptySeries, mergeSeries, satisfies, summarizeSeasons } from './series-index.js';

const byEpisodeAsc = (a, b) => a.episode - b.episode;

export function createSeriesService({ config, client, store, loader, singleflight, metrics, logger, now = Date.now }) {
  const policy = {
    ttlMs: config.seriesTtlSec * 1000,
    swrMs: config.seriesSwrSec * 1000,
    errorMs: config.staleIfErrorSec * 1000,
    merge: mergeSeries,
  };
  const negativeKey = (id) => `negative:series:${id}`;
  const background = new Set();
  let backgroundActive = 0;

  async function fetchUntil(id, { targetSeason = null, base = null, deadline, signal }) {
    const value = base ? cloneIndex(base) : emptySeries(id, now());
    value.earlyStop = false;
    const seen = new Set(value.episodes.map((e) => `${e.season}:${e.episode}`));
    let after = value.complete ? null : value.resumeAfter;
    while (!value.complete) {
      const remaining = deadline - now();
      if (remaining <= 0) throw new ImdbError('timeout', 'series index budget exhausted');
      const result = await client.request(SERIES_PAGE_QUERY, { id, after: after ?? null }, {
        timeoutMs: Math.min(config.pageTimeoutMs, remaining),
        signal,
        label: 'series-page',
      });
      const title = result.data?.data?.title;
      if (!title) throw new ImdbError('not_found', 'series not found');
      const summary = summaryOf(title);
      if (summary.rating != null) {
        value.rating = summary.rating;
        value.votes = summary.votes;
      }
      const conn = title.episodes?.episodes;
      if (!conn) {
        // عنوان غير موجود، أو فيلم بلا حلقات، أو مسلسل بلا حلقات: 404 لا 502.
        throw new ImdbError('not_found', summary.rating == null ? 'series not found' : 'title is not a series');
      }
      for (const edge of conn.edges || []) {
        const node = edge?.node;
        if (!node?.id) continue;
        const nums = node.series?.episodeNumber;
        const s = summaryOf(node);
        if (typeof nums?.seasonNumber !== 'number' || typeof nums?.episodeNumber !== 'number') {
          value.specials.push({ resolvedId: node.id, rating: s.rating, votes: s.votes });
          continue;
        }
        const key = `${nums.seasonNumber}:${nums.episodeNumber}`;
        if (seen.has(key)) continue;
        seen.add(key);
        value.episodes.push({
          season: nums.seasonNumber,
          episode: nums.episodeNumber,
          resolvedId: node.id,
          rating: s.rating,
          votes: s.votes,
        });
        if (nums.seasonNumber > value.maxSeason) value.maxSeason = nums.seasonNumber;
      }
      if (targetSeason != null && value.maxSeason > targetSeason) value.earlyStop = true;
      if (!conn.pageInfo?.hasNextPage) {
        value.complete = true;
        value.resumeAfter = null;
      } else {
        value.resumeAfter = conn.pageInfo.endCursor ?? null;
      }
      if (value.episodes.length >= config.maxEpisodes) {
        value.truncated = true;
        break;
      }
      if (value.earlyStop) break;
      after = value.resumeAfter;
    }
    if (value.complete) value.earlyStop = false;
    value.updatedAt = now();
    value.episodes.sort((a, b) => a.season - b.season || a.episode - b.episode);
    value.specials = [...new Map(value.specials.map((s) => [s.resolvedId, s])).values()];
    return value;
  }

  function scheduleCompletion(id) {
    if (background.has(id) || backgroundActive >= config.backgroundSeriesLimit) return;
    background.add(id);
    backgroundActive++;
    const timer = setTimeout(() => {
      const key = `series:${id}`;
      singleflight
        .run(`seriesbg:${id}`, async () => {
          const base = store.peek(key, now())?.entry.value;
          if (!base || base.complete) return null;
          const value = await fetchUntil(id, {
            targetSeason: null,
            base,
            deadline: now() + config.totalTimeoutMs,
            signal: null,
          });
          store.set(key, mergeSeries(base, value), { ...policy, now: now() });
          metrics.inc('series_background_completed_total');
          return value;
        })
        .catch((err) => logger.warn({ seriesId: id, error: err?.classification || err?.message }, 'background series completion failed'))
        .finally(() => {
          background.delete(id);
          backgroundActive--;
        });
    }, 0);
    timer.unref?.();
  }

  async function refresh(id, targetSeason, signal) {
    const base = store.peek(`series:${id}`, now())?.entry.value ?? null;
    const value = await fetchUntil(id, { targetSeason, base, deadline: now() + config.totalTimeoutMs, signal });
    if (!value.complete) scheduleCompletion(id);
    return value;
  }

  async function getSeries(id, { targetSeason = null, signal } = {}) {
    if (store.get(negativeKey(id), now())) throw new ImdbError('not_found', 'series not found');
    const key = `series:${id}`;
    try {
      let loaded = await loader.load(key, policy, () => refresh(id, targetSeason, signal), { signal });
      for (let i = 0; i < 2 && !satisfies(loaded.value, targetSeason); i++) {
        loaded = await loader.load(key, policy, () => refresh(id, targetSeason, signal), { signal, force: true });
      }
      if (!satisfies(loaded.value, targetSeason)) throw new ImdbError('upstream_error', 'series index incomplete');
      if (!loaded.value.complete) scheduleCompletion(id);
      return loaded;
    } catch (err) {
      if (err?.classification === 'not_found') {
        store.set(negativeKey(id), { id }, { ttlMs: config.negativeTtlSec * 1000, now: now() });
      }
      throw err;
    }
  }

  async function getEpisode(id, season, episode, opts = {}) {
    const loaded = await getSeries(id, { ...opts, targetSeason: season });
    const found = loaded.value.episodes.find((e) => e.season === season && e.episode === episode) ?? null;
    return { found, loaded };
  }

  async function getSeason(id, season, opts = {}) {
    const loaded = await getSeries(id, { ...opts, targetSeason: season });
    const episodes = loaded.value.episodes
      .filter((e) => e.season === season)
      .sort(byEpisodeAsc)
      .map(({ episode, resolvedId, rating, votes }) => ({ episode, resolvedId, rating, votes }));
    return { episodes, loaded };
  }

  return {
    getSeries,
    getEpisode,
    getSeason,
    seasonsSummary: summarizeSeasons,
    policy,
    fetchUntil,
    scheduleCompletion,
  };
}
