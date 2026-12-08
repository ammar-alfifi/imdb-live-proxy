// دمج الطلبات المتطابقة: نداء IMDb واحد لكل مفتاح قيد التنفيذ.
export class SingleFlight {
  constructor() {
    this.inflight = new Map();
  }

  has(key) {
    return this.inflight.has(key);
  }

  get size() {
    return this.inflight.size;
  }

  /** ينفّذ fn مرة واحدة لكل مفتاح؛ الطلبات المتزامنة تشترك في نفس الوعد. */
  run(key, fn) {
    const existing = this.inflight.get(key);
    if (existing) return existing;
    const promise = (async () => fn())().finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }
}
