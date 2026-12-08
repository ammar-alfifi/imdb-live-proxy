#!/usr/bin/env node
// قياس زمن IMDb مباشرةً (مفرد/دفعة/حلقات) — للقراءة فقط، بلا تعديل المشروع.
// الاستخدام: node bench/upstream.mjs [--reps=5] [--out=bench/upstream.json]
import { writeFile } from 'node:fs/promises';

const HOST = 'https://graphql.imdb.com/';
const HEADERS = {
  'content-type': 'application/json',
  'x-imdb-client-name': 'imdb-web-next-local',
  'x-imdb-user-country': 'US',
  'user-agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0',
};

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? true];
  }),
);
const reps = Number(args.reps ?? 5);

const RATING = 'query($id: ID!) { title(id: $id) { ratingsSummary { aggregateRating voteCount } } }';
const EPISODES = `query($id: ID!, $after: ID) { title(id: $id) { episodes { episodes(first: 250, after: $after) {
  pageInfo { hasNextPage endCursor }
  edges { node { id series { episodeNumber { seasonNumber episodeNumber } } ratingsSummary { aggregateRating voteCount } } }
} } } }`;

async function gql(query, variables) {
  const started = performance.now();
  const res = await fetch(HOST, { method: 'POST', headers: HEADERS, body: JSON.stringify({ query, variables }) });
  const text = await res.text();
  return { ms: performance.now() - started, status: res.status, bytes: Buffer.byteLength(text) };
}

function pad(value) {
  return String(value).padStart(8);
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  if (sorted.length === 0) return { min: 0, p50: 0, p95: 0, max: 0 };
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    min: Math.round(sorted[0]),
    p50: Math.round(at(0.5)),
    p95: Math.round(at(0.95)),
    max: Math.round(sorted.at(-1)),
  };
}

const batchIds = Array.from({ length: 50 }, (_, i) => `tt0${300000 + i}`);
const batchQuery = `query { ${batchIds.map((id, i) => `t${i}: title(id: "${id}") { ratingsSummary { aggregateRating voteCount } }`).join(' ')} }`;

const scenarios = [
  { name: 'single rating tt0111161', run: () => gql(RATING, { id: 'tt0111161' }) },
  { name: 'single rating tt0944947', run: () => gql(RATING, { id: 'tt0944947' }) },
  { name: 'batch 50 aliases', run: () => gql(batchQuery, {}) },
  { name: 'episodes GoT (1 page)', run: () => gql(EPISODES, { id: 'tt0944947' }) },
  { name: 'episodes Simpsons (1 page)', run: () => gql(EPISODES, { id: 'tt0096697' }) },
];

console.log(`IMDb upstream benchmark — ${reps} reps each (first rep = warmup)\n`);
console.log(`${'scenario'.padEnd(28)}${pad('p50')}${pad('p95')}${pad('max')}   bytes  status`);
const results = {};
for (const scenario of scenarios) {
  const samples = [];
  let bytes = 0;
  let status = 0;
  for (let i = 0; i < reps; i++) {
    const result = await scenario.run();
    bytes = result.bytes;
    status = result.status;
    if (i > 0) samples.push(result.ms);
  }
  const stats = summarize(samples);
  results[scenario.name] = { ...stats, bytes, status };
  console.log(`${scenario.name.padEnd(28)}${pad(stats.p50)}${pad(stats.p95)}${pad(stats.max)}  ${pad(bytes)}  ${status}`);
}

if (args.out) {
  await writeFile(args.out, JSON.stringify({ capturedAt: new Date().toISOString(), host: HOST, reps, results }, null, 2));
  console.log(`\nwrote ${args.out}`);
}
