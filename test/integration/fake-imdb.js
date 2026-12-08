// خادم IMDb وهمي محلي (fixtures + سلسلة مركّبة للترقيم والتوقف المبكر).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const load = (name) => JSON.parse(fs.readFileSync(path.join(fixturesDir, `${name}.json`), 'utf8'));

const RATINGS = {
  tt0111161: { rating: 9.3, votes: 3_272_265 },
  tt0068646: { rating: 9.2, votes: 2_276_995 },
  tt0944947: { rating: 9.2, votes: 2_690_726 },
};

const syntheticEpisodes = (count = 300) =>
  Array.from({ length: count }, (_, i) => ({
    season: Math.floor(i / 10) + 1,
    episode: (i % 10) + 1,
    id: `tt1${String(i).padStart(6, '0')}`,
    rating: 7 + (i % 20) / 10,
    votes: 100 + i,
  }));

const SERIES = {
  tt0000001: { rating: 8.7, votes: 1000, episodes: syntheticEpisodes() },
  // 800 حلقة في 4 صفحات: يحاكي The Simpsons (اختبار إزالة حدّ 3 صفحات).
  tt0096697: {
    rating: 8.7,
    votes: 500_000,
    episodes: Array.from({ length: 800 }, (_, i) => ({
      season: Math.floor(i / 20) + 1,
      episode: (i % 20) + 1,
      id: `tt3${String(i).padStart(6, '0')}`,
      rating: 6 + (i % 30) / 10,
      votes: 500 + i,
    })),
  },
};

/** يبدأ خادم IMDb وهمي على منفذ عشوائي. state.mode: ok | 429 | 500 | invalid | slow */
export async function startFakeImdb({ delayMs = 150 } = {}) {
  const state = { mode: 'ok', ratingCalls: 0, seriesCalls: 0, calls: [] };

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let payload = {};
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = {};
    }
    const query = String(payload.query || '');
    const variables = payload.variables || {};
    state.calls.push({ query, variables });

    const sendJson = (status, body, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };

    if (state.mode === '429') return sendJson(429, { errors: [] }, { 'retry-after': '2' });
    if (state.mode === '500') return sendJson(500, { errors: [{ message: 'internal secret detail' }] });
    if (state.mode === 'invalid') {
      if (query.includes('episodes(first:')) return sendJson(200, { data: { title: null } });
      return sendJson(200, { errors: [{ extensions: { code: 'BAD_USER_INPUT' } }], data: null });
    }
    if (state.mode === 'slow') await new Promise((r) => setTimeout(r, delayMs));

    if (query.includes('episodes(first:')) {
      state.seriesCalls++;
      const id = variables.id;
      if (!SERIES[id]) {
        if (id === 'tt0944947') return sendJson(200, load('series-got').body);
        return sendJson(200, { data: { title: null } });
      }
      const series = SERIES[id];
      const offset = variables.after ? Number(variables.after) : 0;
      const slice = series.episodes.slice(offset, offset + 250);
      const next = offset + slice.length < series.episodes.length ? String(offset + slice.length) : null;
      const edges = slice.map((e) => ({
        node: {
          id: e.id,
          series: { episodeNumber: { seasonNumber: e.season, episodeNumber: e.episode } },
          ratingsSummary: { aggregateRating: e.rating, voteCount: e.votes },
        },
      }));
      if (offset === 0) edges.push({ node: { id: 'tt19999999', series: null, ratingsSummary: null } });
      return sendJson(200, {
        data: {
          title: {
            ratingsSummary: { aggregateRating: series.rating, voteCount: series.votes },
            episodes: {
              episodes: {
                pageInfo: { hasNextPage: next !== null, endCursor: next },
                edges,
              },
            },
          },
        },
      });
    }

    if (query.includes('t0: title')) {
      state.ratingCalls++;
      const data = {};
      for (const [key, id] of Object.entries(variables)) {
        if (!key.startsWith('id')) continue;
        const index = key.slice(2);
        const summary = RATINGS[id];
        data[`t${index}`] = {
          ratingsSummary: { aggregateRating: summary ? summary.rating : null, voteCount: summary ? summary.votes : 0 },
        };
      }
      return sendJson(200, { data });
    }

    state.ratingCalls++;
    if (variables.id === 'bogus') return sendJson(200, load('rating-invalid').body);
    if (variables.id === 'tt9999999999') return sendJson(200, load('rating-not-found').body);
    const summary = RATINGS[variables.id] ?? { rating: null, votes: 0 };
    return sendJson(200, {
      data: { title: { ratingsSummary: { aggregateRating: summary.rating, voteCount: summary.votes } } },
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
