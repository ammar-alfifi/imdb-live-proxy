// مقارنة المفتاح بزمن ثابت (تجزئة أولاً حتى لا يسرّب الطول).
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value) => createHash('sha256').update(String(value)).digest();

export function isAuthorized(headers, proxyKey) {
  if (!proxyKey) return true;
  const provided = headers['x-proxy-key'];
  if (typeof provided !== 'string' || provided.length === 0) return false;
  return timingSafeEqual(digest(provided), digest(proxyKey));
}
