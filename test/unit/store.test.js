import test from 'node:test';
import assert from 'node:assert/strict';
import { CacheStore } from '../../src/cache/store.js';

const value = { id: 'tt0111161', rating: 9.3 };
let clock = 1_000_000;
const now = () => clock;

test('store: fresh ثم stale ثم expired', () => {
  clock = 1_000_000;
  const store = new CacheStore({ maxEntries: 10, maxBytes: 1e6 });
  store.set('rating:tt0111161', value, { ttlMs: 1000, swrMs: 2000, errorMs: 5000, now: now() });
  assert.equal(store.get('rating:tt0111161', now()).status, 'fresh');
  clock += 1500;
  assert.equal(store.get('rating:tt0111161', now()).status, 'stale');
  clock += 2000; // 3.5s > fresh+swr
  assert.equal(store.get('rating:tt0111161', now()).status, 'expired');
  clock += 5000;
  assert.equal(store.get('rating:tt0111161', now()), null);
});

test('store: ETag ثابت للمحتوى المطابق ومختلف عند التغيير', () => {
  const store = new CacheStore({ maxEntries: 10, maxBytes: 1e6 });
  const a = store.set('k1', { a: 1 }, { ttlMs: 1000, now: 1 });
  const b = store.set('k2', { a: 1 }, { ttlMs: 1000, now: 1 });
  const c = store.set('k3', { a: 2 }, { ttlMs: 1000, now: 1 });
  assert.equal(a.etag, b.etag);
  assert.notEqual(a.etag, c.etag);
  assert.match(a.etag, /^W\/"/);
});

test('store: ميزانية البايتات تُطبق', () => {
  const store = new CacheStore({ maxEntries: 100, maxBytes: 300 });
  for (let i = 0; i < 20; i++) store.set(`k${i}`, { data: 'x'.repeat(50) }, { ttlMs: 60_000, now: 1 });
  assert.ok(store.stats().bytes <= 300);
  assert.ok(store.stats().entries < 20);
});
