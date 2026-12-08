import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoader } from '../../src/cache/loader.js';
import { CacheStore } from '../../src/cache/store.js';
import { SingleFlight } from '../../src/coalesce/singleflight.js';

const policy = { ttlMs: 1000, swrMs: 10_000, errorMs: 60_000 };
const logger = { warn() {}, info() {}, debug() {}, error() {} };
const metrics = { inc() {}, observe() {} };

let clock = 1000;

test('loader: miss ثم hit، وإعادة تحقق خلفية عند stale', async () => {
  clock = 1000;
  const store = new CacheStore({ maxEntries: 10, maxBytes: 1e6 });
  const loader = createLoader({ store, singleflight: new SingleFlight(), metrics, logger, now: () => clock });
  let calls = 0;
  const fetcher = async () => ({ n: ++calls });

  const miss = await loader.load('k', policy, fetcher);
  assert.equal(miss.cached, false);
  assert.equal(calls, 1);

  const hit = await loader.load('k', policy, fetcher);
  assert.equal(hit.cached, true);
  assert.equal(hit.value.n, 1);

  clock += 2000; // ضمن نافذة SWR
  const stale = await loader.load('k', policy, fetcher);
  assert.equal(stale.stale, true);
  assert.equal(stale.value.n, 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 2);
  assert.equal(store.get('k', clock).entry.value.n, 2);
});

test('loader: stale-if-error يخدم النسخة القديمة عند فشل IMDb', async () => {
  clock = 100_000;
  const store = new CacheStore({ maxEntries: 10, maxBytes: 1e6 });
  const loader = createLoader({ store, singleflight: new SingleFlight(), metrics, logger, now: () => clock });
  store.set('k', { n: 1 }, { ttlMs: 1000, swrMs: 1000, errorMs: 50_000, now: clock });
  clock += 1500; // خارج SWR لكن داخل stale-if-error
  const loaded = await loader.load('k', policy, async () => {
    throw new Error('upstream down');
  });
  assert.equal(loaded.stale, true);
  assert.equal(loaded.value.n, 1);
});

test('loader: singleflight يمنع نداءين متزامنين لنفس المفتاح', async () => {
  clock = 200_000;
  const store = new CacheStore({ maxEntries: 10, maxBytes: 1e6 });
  const loader = createLoader({ store, singleflight: new SingleFlight(), metrics, logger, now: () => clock });
  let calls = 0;
  const fetcher = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return { n: calls };
  };
  const results = await Promise.all(Array.from({ length: 10 }, () => loader.load('k', policy, fetcher)));
  assert.equal(calls, 1);
  assert.ok(results.every((r) => r.value.n === 1));
});
