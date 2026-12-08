// معالج HTTP: توجيه، حماية، حدّ معدل/تزامن، قراءة الجسم، أخطاء، وسجلّ طلب واحد.
import { randomUUID } from 'node:crypto';
import { statusForError } from '../imdb/errors.js';
import { isAuthorized } from './auth.js';
import { HttpError } from './errors.js';
import { pickRequestId, clientIp, readJsonBody } from './request.js';

export function createRequestHandler({ config, router, respond, limiter, metrics, logger, now = Date.now }) {
  let inflight = 0;

  function errorDescriptor(err, requestId) {
    if (err instanceof HttpError) {
      return {
        status: err.status,
        body: { ok: false, error: err.error, ...(err.details ? { details: err.details } : {}) },
        headers: err.headers,
        cacheControl: 'no-store',
        cacheStatus: 'BYPASS',
      };
    }
    const status = statusForError(err);
    if (status === 499) {
      metrics.inc('http_client_aborted_total');
      return null;
    }
    const body = { ok: false, error: err?.classification || 'proxy_error', requestId };
    if (err?.retryAfter) body.retryAfter = err.retryAfter;
    return {
      status,
      body,
      headers: err?.retryAfter ? { 'retry-after': String(err.retryAfter) } : undefined,
      cacheControl: 'no-store',
      cacheStatus: 'BYPASS',
    };
  }

  async function onRequest(req, res) {
    const began = now();
    const requestId = pickRequestId(req.headers, randomUUID);
    const rawUrl = req.url || '/';
    const queryIndex = rawUrl.indexOf('?');
    const pathname = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
    const search = queryIndex === -1 ? '' : rawUrl.slice(queryIndex + 1);
    const ip = clientIp(req, config);
    let routeName = 'unmatched';
    let loggedError = null;
    let responseMeta = { cache: null, upstreamMs: 0 };
    inflight++;

    const send = (descriptor = {}) => {
      responseMeta = { cache: descriptor.cacheStatus ?? null, upstreamMs: descriptor.upstreamMs ?? 0 };
      respond(req, res, { ...descriptor, requestId });
    };

    try {
      if (inflight > config.maxConcurrentRequests) {
        metrics.inc('http_overloaded_total');
        send({
          status: 503,
          body: { ok: false, error: 'overloaded', retryAfter: 1 },
          headers: { 'retry-after': '1' },
          cacheStatus: 'BYPASS',
        });
        return;
      }
      const match = router(req.method, pathname);
      if (!match) {
        send({ status: 404, body: { ok: false, error: 'not_found', path: pathname }, cacheStatus: 'BYPASS' });
        return;
      }
      routeName = match.route.name;
      if (match.methodMismatch) {
        send({
          status: 405,
          body: { ok: false, error: 'method_not_allowed' },
          headers: { allow: match.allow },
          cacheStatus: 'BYPASS',
        });
        return;
      }
      if (routeName !== 'health' && !isAuthorized(req.headers, config.proxyKey)) {
        metrics.inc('http_unauthorized_total');
        send({ status: 401, body: { ok: false, error: 'unauthorized' }, cacheStatus: 'BYPASS' });
        return;
      }
      if (routeName !== 'health') {
        const limit = limiter.take(ip);
        if (!limit.allowed) {
          metrics.inc('http_rate_limited_total');
          send({
            status: 429,
            body: { ok: false, error: 'rate_limited', retryAfter: limit.retryAfter },
            headers: { 'retry-after': String(limit.retryAfter) },
            cacheStatus: 'BYPASS',
          });
          return;
        }
      }

      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      const ctx = {
        params: match.params,
        query: new URLSearchParams(search),
        body: null,
        method: req.method,
        signal: controller.signal,
        requestId,
        began,
        ip,
      };
      if (req.method === 'POST') ctx.body = await readJsonBody(req, config.bodyLimitBytes);
      send(await match.route.handler(ctx));
    } catch (err) {
      loggedError = err?.classification || err?.error || err?.message || 'error';
      const descriptor = errorDescriptor(err, requestId);
      if (descriptor) send(descriptor);
      else res.destroy();
    } finally {
      inflight--;
      const ms = now() - began;
      const status = res.statusCode || 0;
      metrics.inc('http_requests_total', {
        route: routeName,
        method: req.method === 'HEAD' ? 'GET' : req.method,
        status: String(status),
      });
      metrics.observe('http_request_duration_ms', ms, { route: routeName });
      if (routeName !== 'health') {
        logger.info({
          requestId,
          method: req.method,
          path: pathname,
          route: routeName,
          status,
          ms,
          cache: responseMeta.cache,
          upstreamMs: Math.round(responseMeta.upstreamMs),
          ip,
          ...(loggedError ? { error: String(loggedError).slice(0, 200) } : {}),
        }, 'request');
      }
    }
  }

  return { onRequest, inflight: () => inflight };
}
