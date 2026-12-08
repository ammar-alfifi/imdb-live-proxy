import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeriesService } from '../../src/imdb/series.js';
import { mergeSeries } from '../../src/imdb/series-index.js';
import { CacheStore } from '../../src/cache/store.js';

const config = {
  pageTimeoutMs: 1000,
  totalTimeoutMs: 5000,
  maxEpisodes: 20_000,
  seriesTtlSec: 1800,
  seriesSwrSec: 3600,
  staleIfErrorSec: 3600,
  backgroundSeriesLimit: 2,
  negativeTtlSec: 120,
};

function episode(season, number, extra = {}) {
  return {
    node: {
      id: `tt1${String(season * 100 + number).padStart(6, '0')}`,
      series: { episodeNumber: { seasonNumber: season, episodeNumber: number } },
      ratingsSummary: { aggregateRating: 8, voteCount: 100 },
      ...extra,
    },
  };
}

function page(edges, { next = null } = {}) {
  return {
    data: {
      data: {
        title: {
          ratingsSummary: { aggregateRating: 8.7, voteCount: 1000 },
          episodes: {
            episodes: {
              pageInfo: { hasNextPage: next !== null, endCursor: next },
              edges,
            },
          },
        },
      },
    },
  };
}

function makeService(responses) {
  const calls = [];
  const client = {
    request: async (_query, vars) => {
      calls.push(vars.after ?? null);
      const key = String(vars.after ?? 'start');
      const response = responses[key];
      if (!response) throw new Error(`no page for ${key}`);
      return response;
    },
  };
  const metrics = { inc() {}, observe() {}, setGauge() {} };
  const logger = { warn() {}, info() {}, debug() {}, error() {} };
  const service = createSeriesService({
    config,
    client,
    store: new CacheStore({ maxEntries: 10, maxBytes: 1e6 }),
    loader: {},
    singleflight: { run: async (_k, fn) => fn(), has: () => false },
    metrics,
    logger,
    now: () => 1000,
  });
  return { service, calls };
}

const first = Array.from({ length: 250 }, (_, i) => episode(Math.floor(i / 10) + 1, (i % 10) + 1));
first.push({ node: { id: 'tt19999999', series: null, ratingsSummary: null } });
const second = Array.from({ length: 50 }, (_, i) => episode(26 + Math.floor(i / 10), (i % 10) + 1));

test('series: التوقف المبكر لموسم موجود في الصفحة الأولى = نداء واحد', async () => {
  const { service, calls } = makeService({
    start: page(first, { next: 'p2' }),
    p2: page(second),
  });
  const value = await service.fetchUntil('tt0000001', { targetSeason: 1, deadline: 9000, signal: null });
  assert.equal(calls.length, 1);
  assert.equal(value.earlyStop, true);
  assert.equal(value.complete, false);
  assert.equal(value.resumeAfter, 'p2');
  assert.equal(value.rating, 8.7);
  assert.ok(value.episodes.some((e) => e.season === 1 && e.episode === 1));
  assert.equal(value.specials.length, 1);
});

test('series: ترقيم حتى النهاية بلا حدّ صفحات', async () => {
  const { service, calls } = makeService({
    start: page(first, { next: 'p2' }),
    p2: page(second),
  });
  const value = await service.fetchUntil('tt0000001', { targetSeason: null, deadline: 9000, signal: null });
  assert.equal(calls.length, 2);
  assert.equal(value.complete, true);
  assert.equal(value.episodes.length, 300);
  assert.equal(value.resumeAfter, null);
  assert.equal(value.episodes.at(-1).season, 30);
});

test('series: إكمال الفهرس من نسخة جزئية (resumeAfter)', async () => {
  const { service, calls } = makeService({
    start: page(first, { next: 'p2' }),
    p2: page(second),
  });
  const partial = await service.fetchUntil('tt0000001', { targetSeason: 1, deadline: 9000, signal: null });
  const value = await service.fetchUntil('tt0000001', { targetSeason: null, base: partial, deadline: 9000, signal: null });
  assert.deepEqual(calls, [null, 'p2']);
  assert.equal(value.complete, true);
  assert.equal(value.episodes.length, 300);
});

test('series: عنوان غير موجود يُصنّف not_found', async () => {
  const { service } = makeService({ start: { data: { data: { title: null } } } });
  await assert.rejects(
    service.fetchUntil('tt9999999999', { targetSeason: null, deadline: 9000, signal: null }),
    (err) => err.classification === 'not_found',
  );
});

test('mergeSeries: دمج بلا تكرار + الحفاظ على الاكتمال', () => {
  const a = {
    id: 'tt1',
    rating: 8,
    votes: 10,
    episodes: [
      { season: 1, episode: 1, resolvedId: 'a1', rating: 7, votes: 5 },
      { season: 1, episode: 2, resolvedId: 'a2', rating: 8, votes: 6 },
    ],
    specials: [{ resolvedId: 's1', rating: null, votes: 0 }],
    complete: false,
    earlyStop: true,
    resumeAfter: 'c1',
    maxSeason: 1,
    updatedAt: 1,
  };
  const b = {
    id: 'tt1',
    rating: 9,
    votes: 20,
    episodes: [
      { season: 1, episode: 2, resolvedId: 'a2', rating: 8.5, votes: 9 },
      { season: 2, episode: 1, resolvedId: 'b1', rating: 6, votes: 1 },
    ],
    specials: [],
    complete: true,
    earlyStop: false,
    resumeAfter: null,
    maxSeason: 2,
    updatedAt: 2,
  };
  const merged = mergeSeries(a, b);
  assert.equal(merged.episodes.length, 3);
  assert.equal(merged.episodes.find((e) => e.season === 1 && e.episode === 2).rating, 8.5);
  assert.equal(merged.complete, true);
  assert.equal(merged.resumeAfter, null);
  assert.equal(merged.earlyStop, false);
  assert.equal(merged.maxSeason, 2);
  assert.equal(merged.rating, 9);
  assert.equal(merged.specials.length, 1);
});
