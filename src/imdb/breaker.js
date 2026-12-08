// قاطع دائرة بسيط: يفتح بعد N فشل متتالٍ، ثم نصف مفتوح (محاولة واحدة) بعد المهلة.
import { ImdbError } from './errors.js';

export function createBreaker({ config, now, metrics, logger }) {
  let failures = 0;
  let firstFailureAt = 0;
  let openUntil = 0;
  let probing = false;

  function recordFailure() {
    const t = now();
    if (failures === 0) firstFailureAt = t;
    failures++;
    if (probing || (failures >= config.breakerFailures && t - firstFailureAt <= config.breakerWindowMs)) {
      openUntil = t + config.breakerOpenMs;
      probing = false;
      metrics.inc('imdb_circuit_opened_total');
      logger.warn({ failures, openMs: config.breakerOpenMs }, 'imdb circuit opened');
    }
  }

  function recordSuccess() {
    failures = 0;
    openUntil = 0;
    probing = false;
  }

  function check() {
    if (openUntil === 0) return;
    const t = now();
    if (t < openUntil) {
      throw new ImdbError('circuit_open', 'imdb circuit open', { retryAfter: Math.ceil((openUntil - t) / 1000) });
    }
    if (probing) throw new ImdbError('circuit_open', 'imdb circuit half-open', { retryAfter: 1 });
    probing = true;
  }

  return { check, recordFailure, recordSuccess };
}
