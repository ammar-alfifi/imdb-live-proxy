import test from 'node:test';
import assert from 'node:assert/strict';
import { Batcher } from '../../src/coalesce/batcher.js';

test('batcher: يجمع العناصر المتقاربة في نداء واحد', async () => {
  const calls = [];
  const batcher = new Batcher({
    windowMs: 5,
    max: 50,
    handler: async (items) => {
      calls.push(items);
      return items.map((x) => x * 2);
    },
  });
  const results = await Promise.all([1, 2, 3, 4].map((n) => batcher.add(n)));
  assert.deepEqual(results, [2, 4, 6, 8]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], [1, 2, 3, 4]);
});

test('batcher: الحد الأعلى يفرض دفعات', async () => {
  const calls = [];
  const batcher = new Batcher({
    windowMs: 50,
    max: 2,
    handler: async (items) => {
      calls.push(items);
      return items.map((x) => x);
    },
  });
  await Promise.all([1, 2, 3, 4].map((n) => batcher.add(n)));
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.length <= 2));
});

test('batcher: فشل الدفعة يُقسّمها ويعزل العنصر السيئ', async () => {
  const batcher = new Batcher({
    windowMs: 5,
    max: 10,
    handler: async (items) => {
      if (items.length > 1) throw new Error('batch failed');
      if (items[0] === 'bad') throw new Error('bad item');
      return items.map((x) => `ok:${x}`);
    },
  });
  const good = batcher.add('good');
  const bad = batcher.add('bad');
  assert.equal(await good, 'ok:good');
  await assert.rejects(bad, /bad item/);
});

test('batcher: نتيجة بطول خاطئ تُرفض', async () => {
  const batcher = new Batcher({ windowMs: 1, max: 10, handler: async () => [] });
  await assert.rejects(batcher.add('x'), /invalid result/);
});
