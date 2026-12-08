#!/usr/bin/env node
// مقارنة قبل/بعد:
//   node bench/compare.mjs [--before=http://old] [--after=http://127.0.0.1:3000]
// بلا --before: يُقارن بالقياسات المحفوظة في bench/baseline.json (الخادم القديم).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, runPool, summarize, scenarios } from './load.mjs';

const baseline = JSON.parse(await readFile(fileURLToPath(new URL('./baseline.json', import.meta.url)), 'utf8'));
const args = parseArgs();
const after = String(args.after || 'http://127.0.0.1:3000').replace(/\/$/, '');
const before = args.before ? String(args.before).replace(/\/$/, '') : null;
const requests = Number(args.requests || 50);
const concurrency = Number(args.concurrency || 10);

async function measure(label, url, scenario, makePath, warmup = 0) {
  const result = await runPool({ url, total: requests, concurrency, makePath, id: 'tt0111161', warmup });
  return { label, ...summarize(result.latencies), statuses: result.statuses };
}

const rows = [];
async function addRow(name, scenario, makePath, baselineKey) {
  const afterRow = await measure('after', after, scenario, makePath, scenario === 'hit' ? 5 : 0);
  let beforeRow;
  if (before) {
    beforeRow = await measure('before', before, scenario, makePath, 0);
  } else {
    const saved = baseline.scenarios[baselineKey];
    beforeRow = saved ? { p50: saved.p50Ms ?? null, p95: saved.p95Ms ?? null, note: saved.note } : {};
  }
  rows.push({ name, beforeRow, afterRow });
}

await addRow('rating hit (متكرر)', 'hit', scenarios.hit, 'rating_miss');
await addRow('rating miss (معرّفات جديدة)', 'miss', scenarios.miss, 'rating_miss');
await addRow('50 عنواناً (دفعة)', 'batch50', scenarios.batch50, 'batch_50');

console.log(`\ncompare — requests=${requests} concurrency=${concurrency}${before ? ` before=${before}` : ' before=baseline.json'}\n`);
console.log(`${'scenario'.padEnd(30)}${'before p50'.padStart(12)}${'after p50'.padStart(12)}${'after p95'.padStart(12)}  statuses`);
for (const { name, beforeRow, afterRow } of rows) {
  const beforeText = beforeRow.p50 == null ? 'n/a' : `${beforeRow.p50}ms`;
  console.log(
    `${name.padEnd(30)}${beforeText.padStart(12)}${`${afterRow.p50}ms`.padStart(12)}${`${afterRow.p95}ms`.padStart(12)}  ${JSON.stringify(afterRow.statuses)}`,
  );
}
console.log('\nملاحظة: الأرقام النسبية هي المهمة؛ زمن IMDb نفسه يتغيّر بين القياسات.');
