// مقاييس Prometheus بلا اعتماديات: عدّادات + هيستوغرامات + gauges.
const DEFAULT_BUCKETS = [1, 2, 5, 10, 25, 50, 100, 200, 400, 800, 1600, 3200, 6400, 12_800];

function labelKey(labels) {
  const keys = Object.keys(labels || {}).sort();
  return keys.map((k) => `${k}="${String(labels[k]).replace(/[\\"\n]/g, '_')}"`).join(',');
}

export function createMetrics({ now = Date.now } = {}) {
  const counters = new Map(); // name -> Map(labelKey -> {labels, value})
  const gauges = new Map();
  const histograms = new Map(); // name -> {buckets, series: Map(labelKey -> {labels, counts, sum, count})}
  const gaugeProviders = [];

  const counterMap = (name) => {
    if (!counters.has(name)) counters.set(name, new Map());
    return counters.get(name);
  };

  function inc(name, labels = {}, amount = 1) {
    const map = counterMap(name);
    const key = labelKey(labels);
    const current = map.get(key);
    if (current) current.value += amount;
    else map.set(key, { labels, value: amount });
  }

  function setGauge(name, labels = {}, value = 0) {
    if (!gauges.has(name)) gauges.set(name, new Map());
    gauges.get(name).set(labelKey(labels), { labels, value });
  }

  function observe(name, value, labels = {}) {
    if (!histograms.has(name)) histograms.set(name, { buckets: DEFAULT_BUCKETS, series: new Map() });
    const hist = histograms.get(name);
    const key = labelKey(labels);
    let series = hist.series.get(key);
    if (!series) {
      series = { labels, counts: new Array(hist.buckets.length).fill(0), sum: 0, count: 0 };
      hist.series.set(key, series);
    }
    series.sum += value;
    series.count++;
    for (let i = 0; i < hist.buckets.length; i++) {
      if (value <= hist.buckets[i]) series.counts[i]++;
    }
  }

  function registerGauge(fn) {
    gaugeProviders.push(fn);
  }

  function render() {
    for (const provider of gaugeProviders) {
      const values = provider();
      for (const [name, value] of Object.entries(values)) setGauge(name, {}, value);
    }
    const lines = [];
    for (const [name, map] of counters) {
      lines.push(`# TYPE ${name} counter`);
      for (const { labels, value } of map.values()) lines.push(`${name}${labels && Object.keys(labels).length ? `{${labelKey(labels)}}` : ''} ${value}`);
    }
    for (const [name, map] of gauges) {
      lines.push(`# TYPE ${name} gauge`);
      for (const { labels, value } of map.values()) lines.push(`${name}${labels && Object.keys(labels).length ? `{${labelKey(labels)}}` : ''} ${value}`);
    }
    for (const [name, hist] of histograms) {
      lines.push(`# TYPE ${name} histogram`);
      for (const series of hist.series.values()) {
        const extra = series.labels && Object.keys(series.labels).length ? `,${labelKey(series.labels)}` : '';
        const suffix = series.labels && Object.keys(series.labels).length ? `{${labelKey(series.labels)}}` : '';
        hist.buckets.forEach((bucket, i) => {
          lines.push(`${name}_bucket{le="${bucket}"${extra}} ${series.counts[i]}`);
        });
        lines.push(`${name}_bucket{le="+Inf"${extra}} ${series.count}`);
        lines.push(`${name}_sum${suffix} ${series.sum}`);
        lines.push(`${name}_count${suffix} ${series.count}`);
      }
    }
    return `${lines.join('\n')}\n`;
  }

  function snapshot() {
    const out = { counters: {}, gauges: {}, histograms: {} };
    for (const [name, map] of counters) out.counters[name] = [...map.values()].map(({ labels, value }) => ({ labels, value }));
    for (const [name, map] of gauges) out.gauges[name] = [...map.values()].map(({ labels, value }) => ({ labels, value }));
    for (const [name, hist] of histograms) {
      out.histograms[name] = [...hist.series.values()].map((s) => ({ labels: s.labels, count: s.count, sum: s.sum }));
    }
    return out;
  }

  return { inc, setGauge, observe, registerGauge, render, snapshot, now };
}

function labelsStr(name, labels) {
  if (!labels || Object.keys(labels).length === 0) return name;
  return `${name}{${labelKey(labels)}}`;
}
