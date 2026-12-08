import test from 'node:test';
import assert from 'node:assert/strict';
import { LRU } from '../../src/cache/lru.js';

test('LRU: إخلاء الأقدم عند تجاوز العدد', () => {
  const lru = new LRU({ maxEntries: 2, maxBytes: 1e9 });
  lru.set('a', 1, 1);
  lru.set('b', 2, 1);
  lru.get('a'); // a أحدث
  lru.set('c', 3, 1);
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.get('c'), 3);
});

test('LRU: إخلاء بسبب ميزانية البايتات', () => {
  const lru = new LRU({ maxEntries: 100, maxBytes: 10 });
  lru.set('a', 'x', 4);
  lru.set('b', 'y', 4);
  lru.set('c', 'z', 4);
  assert.equal(lru.size, 2);
  assert.equal(lru.get('a'), undefined);
  assert.equal(lru.bytes, 8);
});

test('LRU: التحديث والحدّ الأدنى', () => {
  const lru = new LRU({ maxEntries: 10, maxBytes: 10 });
  lru.set('a', 'x', 6);
  lru.set('a', 'y', 6);
  assert.equal(lru.size, 1);
  assert.equal(lru.bytes, 6);
  assert.equal(lru.get('a'), 'y');
  lru.delete('a');
  assert.equal(lru.size, 0);
  assert.equal(lru.bytes, 0);
});
