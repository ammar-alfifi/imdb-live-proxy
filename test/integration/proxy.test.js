import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeImdb } from './fake-imdb.js';
import { makeConfig, startProxy } from './helpers.js';

let fake;
let proxy;
const KEY = 'secret-key';

before(async () => {
  fake = await startFakeImdb();
  proxy = await startProxy(makeConfig(fake.url, { proxyKey: KEY }));
});

after(async () => {
  await proxy.close();
  await fake.close();
});

function request(path, opts = {}) {
  const headers = { 'x-proxy-key': KEY, ...(opts.headers || {}) };
  return fetch(`${proxy.url}${path}`, { ...opts, headers });
}

test('GET /health: عام (بلا مفتاح) وبلا نداء IMDb', async () => {
  const res = await fetch(`${proxy.url}/health`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.service, 'imdb-live-proxy');
  assert.ok(body.uptimeSec >= 0);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('الحماية: 401 بلا مفتاح صحيح', async () => {
  assert.equal((await fetch(`${proxy.url}/rating/tt0111161`)).status, 401);
  assert.equal((await fetch(`${proxy.url}/rating/tt0111161`, { headers: { 'x-proxy-key': 'wrong' } })).status, 401);
});

test('GET /rating/:id: عقد كامل + كاش HIT في الطلب الثاني', async () => {
  const first = await request('/rating/tt0111161');
  const body = await first.json();
  assert.equal(first.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.id, 'tt0111161');
  assert.equal(body.rating, 9.3);
  assert.equal(typeof body.votes, 'number');
  assert.equal(body.source, 'imdb-graphql');
  assert.equal(body.cached, false);
  assert.match(first.headers.get('cache-control'), /s-maxage=900/);
  assert.match(first.headers.get('etag'), /^W\//);
  assert.equal(first.headers.get('x-cache'), 'MISS');

  const second = await request('/rating/tt0111161');
  const cachedBody = await second.json();
  assert.equal(second.headers.get('x-cache'), 'HIT');
  assert.equal(cachedBody.cached, true);
  assert.equal(cachedBody.rating, 9.3);
});

test('GET /rating: غير موجود = 404 لا 502 وبلا تسريب', async () => {
  const res = await request('/rating/tt9999999999');
  const body = await res.json();
  assert.equal(res.status, 404);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'not_found');
  assert.equal(body.rating, null);
  assert.equal(body.snippet, undefined);
  assert.equal(body.message, undefined);
});

test('GET /rating: معرّف غير صالح = 400 قبل نداء IMDb', async () => {
  const before = fake.state.ratingCalls;
  const res = await request('/rating/bogus');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_id');
  assert.equal(fake.state.ratingCalls, before);
});

test('GET /rating/:id/:id2 لم يعد يتجاهل المعرّف الثاني', async () => {
  const res = await request('/rating/tt0111161/tt0068646');
  assert.equal(res.status, 404);
});

test('405 للطرق غير GET/HEAD مع Allow', async () => {
  const res = await request('/rating/tt0111161', { method: 'POST' });
  assert.equal(res.status, 405);
  assert.match(res.headers.get('allow'), /GET/);
});

test('404 لمسار غير معروف', async () => {
  const res = await request('/nope');
  assert.equal(res.status, 404);
});

test('GET /episode: حلقة موجودة + كاش مشترك مع /season', async () => {
  const season = await request('/season/tt0000001/1');
  const seasonBody = await season.json();
  assert.equal(season.status, 200);
  assert.equal(seasonBody.episodes.length, 10);
  assert.equal(seasonBody.episodes[0].episode, 1);

  const episode = await request('/episode/tt0000001/1/3');
  const body = await episode.json();
  assert.equal(episode.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.id, 'tt0000001:1:3');
  assert.equal(body.resolvedId, seasonBody.episodes[2].resolvedId);
  assert.equal(body.season, 1);
  assert.equal(body.episode, 3);
  assert.equal(body.cached, true);
});

test('GET /season: موسم لاحق يكمل الفهرس من resumeAfter', async () => {
  const res = await request('/season/tt0000001/30');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.episodes.length, 10);
  assert.equal(body.episodes.at(-1).episode, 10);
});

test('GET /season: موسم غير موجود = 404', async () => {
  const res = await request('/season/tt0000001/99');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).reason, 'season_not_found');
});

test('GET /season: خطأ صحّة الخطورة #1 — الموسم 39 (بعد 3 صفحات) متاح', async () => {
  const res = await request('/season/tt0096697/39');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.episodes.length, 20);
  assert.equal(body.episodes[0].episode, 1);
});

test('GET /episode: حلقة في موسم بعيد (الخطأ الحرج #1)', async () => {
  const res = await request('/episode/tt0096697/39/1');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).id, 'tt0096697:39:1');
});

test('GET /episode: موسم/حلقة غير صالحين = 400 بلا نداء IMDb', async () => {
  const before = fake.state.seriesCalls;
  const res = await request('/episode/tt0000001/abc/xyz');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_season');
  assert.equal(fake.state.seriesCalls, before);
});

test('GET /series/:id: كل الحلقات + المواسم بلا تكرار', async () => {
  const res = await request('/series/tt0000001');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.complete, true);
  assert.equal(body.episodeCount, 300);
  assert.equal(body.episodes.length, 300);
  assert.equal(body.seasons.length, 30);
  assert.equal(body.seasons[0].season, 1);
  assert.equal(body.seasons[0].episodes, 10);
  assert.equal(body.specials.length, 1);
});

test('GET /ratings: دفعة في نداء IMDb واحد وترتيب النتائج محفوظ', async () => {
  const before = fake.state.ratingCalls;
  const res = await request('/ratings?ids=tt0111161,tt0068646,tt7654321');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.batchSize, 3);
  assert.deepEqual(body.results.map((r) => r.id), ['tt0111161', 'tt0068646', 'tt7654321']);
  assert.equal(body.results[0].rating, 9.3);
  assert.equal(body.results[1].rating, 9.2);
  assert.equal(body.results[2].ok, false);
  assert.equal(body.results[2].error, 'not_found');
  assert.equal(fake.state.ratingCalls - before, 1);
});

test('POST /ratings: نفس العقد + رفض المعرّفات الزائدة وغير الصالحة', async () => {
  const ok = await request('/ratings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['tt0111161', 'tt0068646'] }),
  });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).results.length, 2);

  const tooMany = await request('/ratings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: Array.from({ length: 101 }, (_, i) => `tt${String(1000000 + i)}`) }),
  });
  assert.equal(tooMany.status, 400);
  assert.equal((await tooMany.json()).error, 'too_many_ids');

  const invalid = await request('/ratings?ids=tt0111161,bogus');
  assert.equal(invalid.status, 400);
});

test('POST /ratings: جسم غير صالح = 400 وجسم ضخم = 413', async () => {
  assert.equal((await request('/ratings', { method: 'POST', body: 'not-json' })).status, 400);
  const huge = await request('/ratings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['tt0111161'], padding: 'x'.repeat(10_000) }),
  });
  assert.equal(huge.status, 413);
});

test('ETag + If-None-Match = 304', async () => {
  const first = await request('/rating/tt0111161');
  const etag = first.headers.get('etag');
  const second = await request('/rating/tt0111161', { headers: { 'if-none-match': etag } });
  assert.equal(second.status, 304);
  assert.equal(await second.text(), '');
});

test('ضغط gzip للردود الكبيرة وHEAD بلا جسم', async () => {
  const gz = await request('/series/tt0000001', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gz.status, 200);
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  assert.ok(Number(gz.headers.get('content-length')) < 10_000);

  const head = await request('/series/tt0000001', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.ok(Number(head.headers.get('content-length')) > 0);
});

test('GET /verify: يعمل ويصنّف الوصول', async () => {
  const ok = await request('/verify/tt0111161');
  const body = await ok.json();
  assert.equal(ok.status, 200);
  assert.equal(body.reachable, true);
  assert.equal(body.host, 'render');
  assert.equal(body.rating, 9.3);

  const missing = await request('/verify/tt9999999999');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).reachable, true);
});

test('GET /metrics: صيغة Prometheus وتشمل عدّادات الكاش والطلبات', async () => {
  const res = await request('/metrics');
  const text = await res.text();
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/plain/);
  assert.match(text, /cache_hits_total \d+/);
  assert.match(text, /http_requests_total\{/);
  assert.match(text, /cache_entries \d+/);
});

test('GET /seasons: ملخّصات عدة مسلسلات', async () => {
  const res = await request('/seasons?ids=tt0000001,tt9999999999');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.batchSize, 2);
  assert.equal(body.results[0].ok, true);
  assert.equal(body.results[0].episodeCount, 300);
  assert.equal(body.results[0].seasons.length, 30);
  assert.equal(body.results[1].ok, false);
  assert.equal(body.results[1].error, 'not_found');
});

test('POST /warm: تسخين دفعة تقييمات وفهرس مسلسل ثم HIT', async () => {
  const before = fake.state.ratingCalls;
  const res = await request('/warm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ids: ['tt1375666', 'tt0133093'], series: ['tt0000001'] }),
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.warmed.ratings, 2);
  assert.equal(body.warmed.series, 1);
  assert.equal(body.series[0].ok, true);
  assert.equal(fake.state.ratingCalls - before, 1);

  const hit = await request('/rating/tt1375666');
  assert.equal(hit.headers.get('x-cache'), 'HIT');
});

test('POST /warm: جسم ناقص = 400', async () => {
  const res = await request('/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'missing_ids');
});

test('GET /series و/season: عنوان غير موجود أو فيلم = 404 لا 502', async () => {
  assert.equal((await request('/series/tt9999999999')).status, 404);
  assert.equal((await request('/season/tt9999999999/1')).status, 404);
});

test('ضغط gzip: كل موسم يحمل جسمه ولا يعيد جسم موسم آخر', async () => {
  const a = await request('/season/tt0096697/38', { headers: { 'accept-encoding': 'gzip' } });
  const b = await request('/season/tt0096697/39', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.match(a.headers.get('content-encoding') ?? '', /gzip/);
  assert.match(b.headers.get('content-encoding') ?? '', /gzip/);
  const ja = await a.json();
  const jb = await b.json();
  assert.equal(ja.season, 38);
  assert.equal(jb.season, 39);
  assert.notEqual(ja.episodes[0].resolvedId, jb.episodes[0].resolvedId);
});

test('ETag: موسمان مختلفان لا يتبادلان 304', async () => {
  const a = await request('/season/tt0096697/38', { headers: { 'accept-encoding': 'gzip' } });
  const etag = a.headers.get('etag');
  assert.ok(etag);
  assert.match(etag, /^W\/"[^"]+"$/);
  const b = await request('/season/tt0096697/39', { headers: { 'if-none-match': etag } });
  assert.equal(b.status, 200);
  assert.equal((await b.json()).season, 39);
});
