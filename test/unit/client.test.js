import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/config.js';
import { createImdbClient } from '../../src/imdb/client.js';

const base = {
  ...loadConfig({}),
  imdbHosts: ['http://a.test/', 'http://b.test/'],
  upstreamRetries: 1,
  breakerFailures: 5,
  breakerWindowMs: 10_000,
  breakerOpenMs: 30_000,
  upstreamConcurrency: 8,
  enableHedging: false,
};

const metrics = { inc() {}, observe() {}, setGauge() {} };
const logger = { debug() {}, info() {}, warn() {}, error() {} };

function reply(status, json, headers = {}) {
  return {
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    text: async () => (typeof json === 'string' ? json : JSON.stringify(json)),
  };
}

const QUERY = 'query($id: ID!) { title(id: $id) { ratingsSummary { aggregateRating voteCount } } }';

test('client: نجاح يعيد البيانات وترويسات IMDb', async () => {
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: async () => reply(200, { data: { title: { ratingsSummary: { aggregateRating: 9.3, voteCount: 10 } } } }, { 'x-imdb-graphql-request-id': 'req-1' }),
  });
  const result = await client.request(QUERY, { id: 'tt0111161' });
  assert.equal(result.data.data.title.ratingsSummary.aggregateRating, 9.3);
  assert.equal(result.requestId, 'req-1');
});

test('client: 429 → rate_limited مع retry-after وبلا محاولة ثالثة', async () => {
  let calls = 0;
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: async () => {
      calls++;
      return reply(429, { errors: [] }, { 'retry-after': '7' });
    },
  });
  await assert.rejects(client.request(QUERY, { id: 'tt0111161' }), (err) => {
    assert.equal(err.classification, 'rate_limited');
    assert.equal(err.retryAfter, 7);
    return true;
  });
  assert.equal(calls, 2);
});

test('client: failover إلى المضيف البديل عند 5xx', async () => {
  const hosts = [];
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: async (url) => {
      hosts.push(url);
      if (url.includes('a.test')) return reply(503, 'oops');
      return reply(200, { data: { title: { ratingsSummary: { aggregateRating: 8, voteCount: 1 } } } });
    },
  });
  const result = await client.request(QUERY, { id: 'tt1' });
  assert.equal(result.host, 'b.test');
  assert.deepEqual(hosts, ['http://a.test/', 'http://b.test/']);
});

test('client: BAD_USER_INPUT → invalid_id بلا إعادة محاولة', async () => {
  let calls = 0;
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: async () => {
      calls++;
      return reply(200, { errors: [{ extensions: { code: 'BAD_USER_INPUT' } }], data: { title: null } });
    },
  });
  await assert.rejects(client.request(QUERY, { id: 'tt1' }), (err) => err.classification === 'invalid_id');
  assert.equal(calls, 1);
});

test('client: مهلة → timeout', async () => {
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
  });
  await assert.rejects(client.request(QUERY, { id: 'tt1' }, { timeoutMs: 20 }), (err) => err.classification === 'timeout');
});

test('client: إلغاء العميل → aborted', async () => {
  const client = createImdbClient(base, {
    metrics,
    logger,
    fetchImpl: (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
  });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(
    client.request(QUERY, { id: 'tt1' }, { timeoutMs: 5000, signal: controller.signal }),
    (err) => err.classification === 'aborted',
  );
});

test('client: قاطع الدائرة يفتح بعد فشل متتالٍ ثم يسمح بمحاولة بعد المهلة', async () => {
  let clock = 1000;
  let calls = 0;
  const config = { ...base, upstreamRetries: 0, breakerFailures: 3 };
  const client = createImdbClient(config, {
    metrics,
    logger,
    now: () => clock,
    fetchImpl: async () => {
      calls++;
      return reply(500, 'down');
    },
  });
  for (let i = 0; i < 3; i++) {
    await assert.rejects(client.request(QUERY, { id: 'tt1' }), (err) => err.classification === 'upstream_error');
  }
  await assert.rejects(client.request(QUERY, { id: 'tt1' }), (err) => err.classification === 'circuit_open');
  assert.equal(calls, 3);
  clock += 30_001;
  await assert.rejects(client.request(QUERY, { id: 'tt1' }), (err) => err.classification === 'upstream_error');
  assert.equal(calls, 4);
});
