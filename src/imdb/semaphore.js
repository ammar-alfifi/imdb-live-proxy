// حدّ تزامن نحو IMDb مع طابور انتظار قابل للإلغاء (حماية من حجب IP الوسيط).
import { ImdbError } from './errors.js';

export function createSemaphore({ limit, metrics }) {
  let active = 0;
  const waiters = [];

  async function acquire(signal) {
    if (active < limit) {
      active++;
      metrics.setGauge('imdb_active_requests', {}, active);
      return;
    }
    await new Promise((resolve, reject) => {
      const waiter = { resolve, reject };
      waiters.push(waiter);
      if (!signal) return;
      signal.addEventListener('abort', () => {
        const index = waiters.indexOf(waiter);
        if (index >= 0) waiters.splice(index, 1);
        reject(new ImdbError('aborted', 'client disconnected'));
      }, { once: true });
    });
  }

  function release() {
    const next = waiters.shift();
    if (next) next.resolve();
    else active = Math.max(0, active - 1);
    metrics.setGauge('imdb_active_requests', {}, active);
  }

  return { acquire, release, get active() { return active; } };
}
