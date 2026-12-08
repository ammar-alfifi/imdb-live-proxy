import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeImdb } from './fake-imdb.js';
import { makeConfig, startProxy } from './helpers.js';

test('حدّ المعدل: 429 مع Retry-After', async () => {
  const fake = await startFakeImdb();
  const proxy = await startProxy(makeConfig(fake.url, { rateLimitPerMin: 2 }));
  try {
    assert.equal((await fetch(`${proxy.url}/rating/tt0111161`)).status, 200);
    assert.equal((await fetch(`${proxy.url}/rating/tt0068646`)).status, 200);
    const limited = await fetch(`${proxy.url}/rating/tt0944947`);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.equal((await limited.json()).error, 'rate_limited');
    assert.equal((await fetch(`${proxy.url}/health`)).status, 200); // health معفى
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('خطأ IMDb 5xx: 502 بلا تسريب نص الخطأ', async () => {
  const fake = await startFakeImdb();
  fake.state.mode = '500';
  const proxy = await startProxy(makeConfig(fake.url));
  try {
    const res = await fetch(`${proxy.url}/rating/tt0111161`);
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.error, 'upstream_error');
    assert.equal(JSON.stringify(body).includes('internal secret'), false);
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('BAD_USER_INPUT من IMDb → invalid_id و400', async () => {
  const fake = await startFakeImdb();
  fake.state.mode = 'invalid';
  const proxy = await startProxy(makeConfig(fake.url));
  try {
    const res = await fetch(`${proxy.url}/rating/tt0111161`);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'invalid_id');
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('قاطع الدائرة: 503 circuit_open بعد فشل متتالٍ', async () => {
  const fake = await startFakeImdb();
  fake.state.mode = '500';
  const proxy = await startProxy(makeConfig(fake.url, { breakerFailures: 2 }));
  try {
    assert.equal((await fetch(`${proxy.url}/rating/tt0111161`)).status, 502);
    assert.equal((await fetch(`${proxy.url}/rating/tt0111161`)).status, 502);
    const open = await fetch(`${proxy.url}/rating/tt0111161`);
    assert.equal(open.status, 503);
    const body = await open.json();
    assert.equal(body.error, 'circuit_open');
    assert.ok(Number(open.headers.get('retry-after')) >= 1);
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('singleflight + batching: 10 طلبات متزامنة لنفس العنوان = نداء IMDb واحد', async () => {
  const fake = await startFakeImdb({ delayMs: 120 });
  fake.state.mode = 'slow';
  const proxy = await startProxy(makeConfig(fake.url, { batchWindowMs: 5, upstreamRetries: 0 }));
  try {
    const before = fake.state.ratingCalls;
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => fetch(`${proxy.url}/rating/tt0111161`)),
    );
    const bodies = await Promise.all(responses.map((r) => r.json()));
    assert.deepEqual(new Set(responses.map((r) => r.status)), new Set([200]));
    assert.ok(bodies.every((b) => b.rating === 9.3));
    assert.equal(fake.state.ratingCalls - before, 1);
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('إلغاء العميل لا يترك نداء IMDb عالقاً', async () => {
  const fake = await startFakeImdb({ delayMs: 200 });
  fake.state.mode = 'slow';
  const proxy = await startProxy(makeConfig(fake.url));
  try {
    const controller = new AbortController();
    const pending = fetch(`${proxy.url}/rating/tt0111161`, { signal: controller.signal }).catch((err) => err);
    setTimeout(() => controller.abort(), 30);
    const err = await pending;
    assert.equal(err.name, 'AbortError');
    await new Promise((r) => setTimeout(r, 50));
    const health = await fetch(`${proxy.url}/health`);
    assert.equal(health.status, 200);
  } finally {
    await proxy.close();
    await fake.close();
  }
});

test('تهيئة غير صالحة تفشل مبكراً (لا إقلاع بخطأ صامت)', async () => {
  const { loadConfig } = await import('../../src/config.js');
  assert.throws(() => loadConfig({ PORT: 'abc' }), /invalid env value/);
  assert.throws(() => loadConfig({ LOG_LEVEL: 'loud' }), /invalid LOG_LEVEL/);
  assert.throws(() => loadConfig({ IMDB_HOSTS: 'not a url' }), /Invalid URL/);
});
