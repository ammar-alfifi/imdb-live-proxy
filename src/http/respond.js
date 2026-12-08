// ردود JSON: ETag/304، ضغط br/gzip، ترويسات كاش موحّدة، ودعم HEAD.
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib';

const MIN_COMPRESS_BYTES = 1024;
const COMPRESS_CACHE_MAX = 200;
const weakEtag = (payload) => `W/"${createHash('sha1').update(payload).digest('base64url')}"`;
const VALID_ETAG = /^(W\/)?"[^"]*"$/;
// قد يكون البذرة ETag كاملاً من الكاش، أو بذرة خام (نص + معرّف الموسم/الحلقة).
const etagFromSeed = (seed, payload) => (seed ? (VALID_ETAG.test(seed) ? seed : weakEtag(seed)) : weakEtag(payload));

function etagMatches(header, etag) {
  if (!header || !etag) return false;
  const wanted = etag.replace(/^W\//, '');
  return header
    .split(',')
    .map((token) => token.trim())
    .some((token) => token === '*' || token.replace(/^W\//, '') === wanted);
}

export function createResponder({ config, metrics }) {
  const compressed = new Map();

  function compress(key, payload, encoding) {
    const cacheKey = `${key}|${encoding}`;
    const cached = compressed.get(cacheKey);
    if (cached) return cached;
    const buffer = encoding === 'br'
      ? brotliCompressSync(payload, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: payload.length },
      })
      : gzipSync(payload, { level: 5 });
    if (compressed.size >= COMPRESS_CACHE_MAX) compressed.delete(compressed.keys().next().value);
    compressed.set(cacheKey, buffer);
    return buffer;
  }

  return function respond(req, res, descriptor = {}) {
    const {
      status = 200,
      body,
      headers = {},
      cacheControl = 'no-store',
      cacheStatus,
      age = 0,
      upstreamMs = 0,
      requestId,
      etagSeed,
      contentType = 'application/json; charset=utf-8',
      compress: allowCompress = true,
    } = descriptor;

    let payload;
    let etag;
    if (Buffer.isBuffer(body)) {
      payload = body;
      etag = etagFromSeed(etagSeed, payload);
    } else if (typeof body === 'string') {
      payload = Buffer.from(body);
      etag = etagFromSeed(etagSeed, payload);
    } else if (body === undefined || body === null) {
      payload = Buffer.alloc(0);
      etag = etagSeed ?? undefined;
    } else {
      const json = JSON.stringify(body);
      payload = Buffer.from(json);
      etag = etagFromSeed(etagSeed, payload);
    }

    const notModified = etag ? etagMatches(req.headers['if-none-match'], etag) : false;
    let outPayload = payload;
    let encoding = null;
    if (!notModified && allowCompress && payload.length >= MIN_COMPRESS_BYTES && status !== 304) {
      const accepted = String(req.headers['accept-encoding'] || '');
      if (accepted.includes('br')) encoding = 'br';
      else if (accepted.includes('gzip')) encoding = 'gzip';
      // مفتاح نسخة الضغط = بصمة المحتوى نفسه، لا ETag: ETag قد يكون مشتركاً بين تمثيلات مختلفة.
      if (encoding) {
        const contentHash = createHash('sha1').update(payload).digest('base64url');
        outPayload = compress(contentHash, payload, encoding);
      }
    }

    const responseHeaders = {
      'content-type': contentType,
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
      'x-request-id': requestId,
      'x-cache': cacheStatus ?? 'MISS',
      'x-upstream-ms': String(Math.max(0, Math.round(upstreamMs))),
      age: String(Math.max(0, Math.floor(age))),
    };
    if (etag) responseHeaders.etag = etag;
    if (encoding) {
      responseHeaders['content-encoding'] = encoding;
      responseHeaders.vary = 'accept-encoding';
    }
    if (config.allowOrigin) {
      responseHeaders['access-control-allow-origin'] = config.allowOrigin;
      responseHeaders['access-control-expose-headers'] = 'etag, age, x-cache, x-request-id, x-upstream-ms';
    }
    if (status !== 304) responseHeaders['content-length'] = String(outPayload.length);

    res.writeHead(notModified ? 304 : status, { ...responseHeaders, ...headers });
    metrics.inc('http_responses_total', { status: String(notModified ? 304 : status) });
    if (req.method === 'HEAD' || notModified) res.end();
    else res.end(outPayload);
  };
}
