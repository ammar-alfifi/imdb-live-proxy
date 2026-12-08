// طبقة كاش: TTL + stale-while-revalidate + stale-if-error + ETag.
import { createHash } from 'node:crypto';
import { LRU } from './lru.js';

const serialize = (value) => JSON.stringify(value);
const etagOf = (json) => `W/"${createHash('sha1').update(json).digest('base64url')}"`;

export class CacheStore {
  constructor({ maxEntries = 50_000, maxBytes = 64 * 1024 * 1024, lru } = {}) {
    this.lru = lru ?? new LRU({ maxEntries, maxBytes });
  }

  /**
   * freshUntil: نهاية الصلاحية الكاملة، staleUntil: نهاية SWR،
   * errorUntil: نهاية فترة stale-if-error (تُخدم فقط عند فشل IMDb).
   */
  set(key, value, { ttlMs, swrMs = 0, errorMs = 0, now = Date.now() }) {
    const json = serialize(value);
    const bytes = Buffer.byteLength(json) + Buffer.byteLength(key) + 64;
    const entry = {
      value,
      json,
      bytes,
      etag: etagOf(json),
      storedAt: now,
      freshUntil: now + ttlMs,
      staleUntil: now + ttlMs + swrMs,
      errorUntil: now + Math.max(swrMs, errorMs) + ttlMs,
    };
    this.lru.set(key, entry, bytes);
    return entry;
  }

  get(key, now = Date.now()) {
    const entry = this.lru.get(key);
    if (!entry || now > entry.errorUntil) {
      if (entry) this.lru.delete(key);
      return null;
    }
    const age = Math.max(0, now - entry.storedAt);
    if (now <= entry.freshUntil) return { status: 'fresh', entry, age };
    if (now <= entry.staleUntil) return { status: 'stale', entry, age };
    return { status: 'expired', entry, age };
  }

  peek(key, now = Date.now()) {
    const entry = this.lru.peek(key);
    if (!entry || now > entry.errorUntil) return null;
    return { entry, age: Math.max(0, now - entry.storedAt) };
  }

  delete(key) {
    return this.lru.delete(key);
  }

  clear() {
    this.lru.clear();
  }

  stats() {
    return { entries: this.lru.size, bytes: this.lru.bytes, hits: this.lru.hits, misses: this.lru.misses, evictions: this.lru.evictions };
  }
}
