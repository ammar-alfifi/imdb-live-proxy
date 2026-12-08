// أدوات الطلب: request-id، عنوان العميل، وقراءة جسم JSON محدود.
import { HttpError } from './errors.js';

const REQUEST_ID_RE = /^[A-Za-z0-9_.:-]{1,100}$/;

export function pickRequestId(headers, randomUUID) {
  const provided = headers['x-request-id'];
  if (typeof provided === 'string' && REQUEST_ID_RE.test(provided)) return provided;
  return randomUUID();
}

export function clientIp(req, config) {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length > 0) return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export async function readJsonBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, 'body_too_large', { headers: { connection: 'close' } });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'body_too_large', { headers: { connection: 'close' } });
    chunks.push(chunk);
  }
  if (size === 0) throw new HttpError(400, 'bad_body');
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed;
  } catch {
    throw new HttpError(400, 'bad_body');
  }
}
