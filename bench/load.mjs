#!/usr/bin/env node
// حمل على الوسيط: سيناريوهات hit / miss / mixed / batch50 / series، مع p50/p95/p99 وRPS.
// الاستخدام: node bench/load.mjs [--url=http://127.0.0.1:3000] [--scenario=hit] [--requests=200] [--concurrency=20]
import { pathToFileURL } from 'node:url';

export function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const [key, inline] = arg.slice(2).split('=');
    if (inline !== undefined) out[key] = inline;
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

export function percentile(sorted, q) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: Math.round(sorted[0] ?? 0),
    p50: Math.round(percentile(sorted, 0.5)),
    p95: Math.round(percentile(sorted, 0.95)),
    p99: Math.round(percentile(sorted, 0.99)),
    max: Math.round(sorted.at(-1) ?? 0),
    avg: Math.round(sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length)),
  };
}

export const scenarios = {
  hit: (i, id) => `/rating/${id}`,
  miss: (i) => `/rating/tt${String(1_000_000 + i).padStart(7, '0')}`,
  mixed: (i, id) => (i % 10 === 0 ? `/rating/tt${String(1_000_000 + i).padStart(7, '0')}` : `/rating/${id}`),
  batch50: (i) => {
    const ids = Array.from({ length: 50 }, (_, n) => `tt${String(2_000_000 + i * 50 + n).padStart(7, '0')}`);
    return `/ratings?ids=${ids.join(',')}`;
  },
  series: () => '/series/tt0944947',
  season: () => '/season/tt0944947/1',
};

async function hit(url) {
  const started = performance.now();
  let res;
  try {
    res = await fetch(url);
  } catch (error) {
    return { ms: performance.now() - started, status: 0, error: error.message };
  }
  await res.arrayBuffer().catch(() => {});
  return { ms: performance.now() - started, status: res.status };
}

export async function runPool({ url, total, concurrency, makePath, id, warmup = 0 }) {
  for (let i = 0; i < warmup; i++) await hit(url + makePath(i, id));
  const latencies = [];
  const statuses = {};
  let next = 0;
  const started = performance.now();
  const worker = async () => {
    while (next < total) {
      const index = next++;
      const result = await hit(url + makePath(index, id));
      latencies.push(result.ms);
      const key = result.error ? 'network_error' : String(result.status);
      statuses[key] = (statuses[key] || 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  const elapsed = performance.now() - started;
  return { latencies, statuses, elapsedMs: elapsed, rps: (total / elapsed) * 1000 };
}

async function main() {
  const args = parseArgs();
  const url = String(args.url || process.env.PROXY_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const scenario = String(args.scenario || 'mixed');
  const total = Number(args.requests || 200);
  const concurrency = Number(args.concurrency || 20);
  const id = String(args.id || 'tt0111161');
  if (!scenarios[scenario]) {
    console.error(`unknown scenario "${scenario}" (use: ${Object.keys(scenarios).join(', ')})`);
    process.exit(1);
  }
  console.log(`load: ${url} scenario=${scenario} requests=${total} concurrency=${concurrency}\n`);
  const result = await runPool({ url, total, concurrency, makePath: scenarios[scenario], id, warmup: 5 });
  const stats = summarize(result.latencies);
  console.log(`statuses: ${JSON.stringify(result.statuses)}`);
  console.log(`rps: ${result.rps.toFixed(1)}  elapsed: ${(result.elapsedMs / 1000).toFixed(2)}s`);
  console.log(`latency ms: min=${stats.min} p50=${stats.p50} p95=${stats.p95} p99=${stats.p99} max=${stats.max} avg=${stats.avg}`);
  if (args.out) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(args.out, JSON.stringify({ url, scenario, total, concurrency, stats, statuses: result.statuses, rps: result.rps }, null, 2));
    console.log(`wrote ${args.out}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
