import test from 'node:test';
import assert from 'node:assert/strict';
import { SingleFlight } from '../../src/coalesce/singleflight.js';

test('singleflight: طلبات متزامنة = تنفيذ واحد', async () => {
  const sf = new SingleFlight();
  let calls = 0;
  const fn = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 20));
    return 'value';
  };
  const results = await Promise.all(Array.from({ length: 20 }, () => sf.run('k', fn)));
  assert.equal(calls, 1);
  assert.deepEqual(new Set(results), new Set(['value']));
  assert.equal(sf.size, 0);
});

test('singleflight: مفتاح مختلف = تنفيذ مستقل، والفشل لا يعلّق الخريطة', async () => {
  const sf = new SingleFlight();
  let calls = 0;
  const ok = async () => {
    calls++;
    return 1;
  };
  await Promise.all([sf.run('a', ok), sf.run('b', ok)]);
  assert.equal(calls, 2);
  await assert.rejects(sf.run('c', async () => {
    throw new Error('boom');
  }), /boom/);
  assert.equal(sf.size, 0);
  assert.equal(await sf.run('c', ok), 1);
});
