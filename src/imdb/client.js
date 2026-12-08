// عميل IMDb GraphQL: مهلات، إعادة محاولة/تجاوز مضيف، قاطع دائرة، وإلغاء عند انفصال العميل.
import { ImdbError } from './errors.js';
import { createBreaker } from './breaker.js';
import { createSemaphore } from './semaphore.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0';
const GQL_HEADERS = {
  'content-type': 'application/json',
  'x-imdb-client-name': 'imdb-web-next-local',
  'x-imdb-user-country': 'US',
  'user-agent': UA,
  accept: 'application/json',
};

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ImdbError('aborted', 'client disconnected'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new ImdbError('aborted', 'client disconnected'));
    }, { once: true });
  });

export function createImdbClient(config, { fetchImpl = fetch, metrics, logger, now = Date.now } = {}) {
  const hosts = config.imdbHosts;
  let hostIndex = 0;
  const breaker = createBreaker({ config, now, metrics, logger });
  const slots = createSemaphore({ limit: config.upstreamConcurrency, metrics });

  const hostLabel = (host) => {
    try {
      return new URL(host).host;
    } catch {
      return host;
    }
  };

  function classifyResponse(res, json, text) {
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after')) || 1;
      throw new ImdbError('rate_limited', 'imdb rate limited', { status: 429, retryAfter });
    }
    if (res.status >= 500) throw new ImdbError('upstream_error', `imdb http ${res.status}`);
    if (json === null) throw new ImdbError('upstream_error', 'imdb returned invalid json', { cause: text.slice(0, 120) });
    const errors = Array.isArray(json.errors) ? json.errors : [];
    const codes = errors.map((e) => e?.extensions?.code).filter(Boolean);
    if (codes.includes('BAD_USER_INPUT')) throw new ImdbError('invalid_id', 'imdb rejected id');
    if (json.data == null && errors.length > 0) throw new ImdbError('upstream_error', errors[0]?.message || 'imdb graphql error');
  }

  async function attemptOnce(host, body, { timeoutMs, signal }) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const started = now();
    let res;
    try {
      metrics.inc('imdb_requests_total', { host: hostLabel(host) });
      res = await fetchImpl(host, { method: 'POST', headers: GQL_HEADERS, body, signal: combined });
    } catch (err) {
      if (signal?.aborted) throw new ImdbError('aborted', 'client disconnected', { cause: err });
      if (timeoutSignal.aborted) throw new ImdbError('timeout', `imdb timeout after ${timeoutMs}ms`, { cause: err });
      throw new ImdbError('upstream_error', 'imdb network error', { cause: err });
    }
    let text;
    try {
      text = await res.text();
    } catch (err) {
      if (signal?.aborted) throw new ImdbError('aborted', 'client disconnected', { cause: err });
      throw new ImdbError('timeout', 'imdb body read failed', { cause: err });
    }
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    classifyResponse(res, json, text);
    const ms = now() - started;
    metrics.observe('imdb_request_duration_ms', ms, { kind: 'ok' });
    return {
      data: json,
      status: res.status,
      host: hostLabel(host),
      requestId: res.headers.get('x-imdb-graphql-request-id') || null,
      region: res.headers.get('x-imdb-graphql-region') || null,
      ms,
    };
  }

  async function attempt(host, body, options) {
    await slots.acquire(options.signal);
    try {
      return await attemptOnce(host, body, options);
    } finally {
      slots.release();
    }
  }

  async function hedged(body, opts) {
    const controller = new AbortController();
    const signal = opts.signal ? AbortSignal.any([opts.signal, controller.signal]) : controller.signal;
    const primary = attempt(hosts[hostIndex % hosts.length], body, { ...opts, signal });
    let timer = null;
    let secondary = null;
    const secondaryPromise = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        hostIndex++;
        secondary = attempt(hosts[hostIndex % hosts.length], body, { ...opts, signal });
        secondary.then(resolve, reject);
      }, config.hedgeDelayMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([primary, secondaryPromise]);
    } catch (err) {
      if (secondary) {
        try {
          return await secondary;
        } catch {
          /* نُبلّغ خطأ المحاولة الأساسية */
        }
      }
      throw err;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async function request(query, variables, { timeoutMs = config.ratingTimeoutMs, signal, label = 'query' } = {}) {
    breaker.check();
    const body = JSON.stringify({ query, variables });
    let lastError = null;
    for (let attemptIndex = 0; attemptIndex <= config.upstreamRetries; attemptIndex++) {
      const host = hosts[hostIndex % hosts.length];
      const started = now();
      try {
        const result = config.enableHedging && hosts.length > 1
          ? await hedged(body, { timeoutMs, signal })
          : await attempt(host, body, { timeoutMs, signal });
        breaker.recordSuccess();
        logger.debug({ label, host: result.host, ms: result.ms, upstreamRequestId: result.requestId }, 'imdb request ok');
        return result;
      } catch (err) {
        lastError = err;
        metrics.inc('imdb_errors_total', { classification: err.classification || 'unknown' });
        if (err.classification === 'aborted' || err.classification === 'invalid_id') throw err;
        breaker.recordFailure();
        logger.warn({ label, host: hostLabel(host), ms: now() - started, error: err.classification, message: err.message }, 'imdb attempt failed');
        if (attemptIndex < config.upstreamRetries) {
          hostIndex++;
          await sleep(100 * 2 ** attemptIndex + Math.floor(Math.random() * 50), signal);
        }
      }
    }
    throw lastError;
  }

  return { request, hosts };
}
