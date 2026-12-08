// LRU بحدّين: عدد المدخلات وميزانية البايتات. Map تحفظ ترتيب الإدراج ⇒ O(1).
export class LRU {
  constructor({ maxEntries = 50_000, maxBytes = 64 * 1024 * 1024 } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.map = new Map();
    this.bytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  get size() {
    return this.map.size;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    this.map.delete(key);
    this.map.set(key, entry); // إعادة إدراج = أحدث استخدام
    return entry.value;
  }

  peek(key) {
    return this.map.get(key)?.value;
  }

  has(key) {
    return this.map.has(key);
  }

  /** value: أي قيمة، bytes: تقدير حجمها بالبايت. */
  set(key, value, bytes = 0) {
    if (this.map.has(key)) {
      const old = this.map.get(key);
      this.bytes -= old.bytes;
      this.map.delete(key);
    }
    const entry = { value, bytes };
    this.map.set(key, entry);
    this.bytes += bytes;
    this.#evict();
    return entry.value;
  }

  delete(key) {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.bytes -= entry.bytes;
    this.map.delete(key);
    return true;
  }

  clear() {
    this.map.clear();
    this.bytes = 0;
  }

  #evict() {
    while (this.map.size > this.maxEntries || this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      const entry = this.map.get(oldest.value);
      this.bytes -= entry.bytes;
      this.map.delete(oldest.value);
      this.evictions++;
    }
  }
}
