import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../../src/http/ratelimit.js';

test('ratelimit: يستنفد ثم يرفض مع retry-after', () => {
  let clock = 0;
  const limiter = createRateLimiter({ perMin: 2, now: () => clock });
  assert.equal(limiter.take('1.1.1.1').allowed, true);
  assert.equal(limiter.take('1.1.1.1').allowed, true);
  const rejected = limiter.take('1.1.1.1');
  assert.equal(rejected.allowed, false);
  assert.ok(rejected.retryAfter >= 1);
  assert.equal(limiter.take('2.2.2.2').allowed, true);
});

test('ratelimit: إعادة التعبئة الزمنية', () => {
  let clock = 0;
  const limiter = createRateLimiter({ perMin: 60, now: () => clock });
  for (let i = 0; i < 60; i++) assert.equal(limiter.take('ip').allowed, true);
  assert.equal(limiter.take('ip').allowed, false);
  clock += 1000; // 1 طلب/ثانية
  assert.equal(limiter.take('ip').allowed, true);
});

test('ratelimit: التعطيل بـ 0', () => {
  const limiter = createRateLimiter({ perMin: 0 });
  for (let i = 0; i < 1000; i++) assert.equal(limiter.take('ip').allowed, true);
});
