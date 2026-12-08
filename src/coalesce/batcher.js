// Micro-batcher: يجمع الطلبات الواردة خلال نافذة قصيرة في نداء واحد،
// ويقسّم الدفعة عند الفشل الكلي مرة واحدة (partial failure لا يُسقط الجميع).
export class Batcher {
  /**
   * @param {(items:any[]) => Promise<any[]>} handler يجب أن يرجع مصفوفة بنفس الطول
   * @param {{windowMs?:number, max?:number, maxSplitDepth?:number, setTimeoutFn?:Function}} opts
   */
  constructor({ handler, windowMs = 5, max = 50, maxSplitDepth = 1, setTimeoutFn = setTimeout }) {
    this.handler = handler;
    this.windowMs = windowMs;
    this.max = max;
    this.maxSplitDepth = maxSplitDepth;
    this.setTimeoutFn = setTimeoutFn;
    this.queue = [];
    this.timer = null;
    this.flushing = false;
    this.batches = 0;
    this.sizes = [];
  }

  size() {
    return this.queue.length;
  }

  /** يضيف عنصراً ويعيد وعداً بنتيجته المفردة. */
  add(item) {
    return new Promise((resolve, reject) => {
      this.queue.push({ item, resolve, reject });
      if (this.queue.length >= this.max) this.#schedule(0);
      else this.#schedule(this.windowMs);
    });
  }

  #schedule(delay) {
    if (this.timer !== null || this.flushing) return;
    this.timer = this.setTimeoutFn(() => {
      this.timer = null;
      this.flush().catch(() => {});
    }, delay);
    if (typeof this.timer?.unref === 'function') this.timer.unref();
  }

  async flush() {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;
    const batch = this.queue.splice(0, this.max);
    this.batches++;
    this.sizes.push(batch.length);
    if (this.sizes.length > 1000) this.sizes.shift();
    try {
      const outcomes = await this.#runAll(batch.map((e) => e.item), 0);
      batch.forEach((entry, i) => {
        if (outcomes[i].ok) entry.resolve(outcomes[i].value);
        else entry.reject(outcomes[i].error);
      });
    } finally {
      this.flushing = false;
      if (this.queue.length > 0) this.#schedule(this.queue.length >= this.max ? 0 : this.windowMs);
    }
  }

  // يعيد نتيجة مستقلة لكل عنصر: فشل عنصر لا يُسقط بقية الدفعة.
  async #runAll(items, depth) {
    try {
      const out = await this.handler(items);
      if (!Array.isArray(out) || out.length !== items.length) throw new Error('batcher: handler returned invalid result');
      return out.map((value) => ({ ok: true, value }));
    } catch (err) {
      // تقسيم الدفعة نصفين (مرة واحدة): عزل العنصر السيئ عن الدفعة.
      if (items.length > 1 && depth < this.maxSplitDepth) {
        const mid = Math.ceil(items.length / 2);
        const [left, right] = await Promise.all([
          this.#runAll(items.slice(0, mid), depth + 1),
          this.#runAll(items.slice(mid), depth + 1),
        ]);
        return [...left, ...right];
      }
      return items.map(() => ({ ok: false, error: err }));
    }
  }

  async drain() {
    while (this.queue.length > 0 || this.flushing) {
      if (this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      await this.flush();
      if (this.queue.length === 0) break;
    }
  }
}
