# imdb-live-proxy v2

وسيط HTTP صغير (Node.js 22+، **صفر اعتماديات**) يمرّر بيانات IMDb اللحظية من مضيف غير محجوب
(Render) إلى تطبيق المستهلك (`shownow.pages.dev`)، مع **كاش متعدد الطبقات**، **دمج طلبات
متطابقة (singleflight)**، **تجميع تقييمات في نداء GraphQL واحد**، و**فهرس حلقات** يخدم
`/episode` و`/season` و`/series` معاً.

> الخطة الكاملة والأسباب والقياسات في [`PLAN.md`](./PLAN.md). هذا الملف يوثّق **ما نُفِّذ فعلاً**.

---

## 1. البدء السريع

```bash
npm start                 # http://localhost:3000
npm test                  # 69 اختباراً (node:test، بلا اعتماديات)
npm run lint              # node --check لكل الملفات
```

بمتغيّرات بيئة من ملف:

```bash
node --env-file=.env server.js      # Node 22+
# أو: export $(grep -v '^#' .env | xargs) && npm start
```

مثال سريع:

```bash
curl -s localhost:3000/health
curl -s localhost:3000/rating/tt0111161
curl -s localhost:3000/season/tt0944947/1
curl -s localhost:3000/series/tt0944947
curl -s 'localhost:3000/ratings?ids=tt0111161,tt0068646,tt1375666'
```

مع مفتاح: أضف `-H 'x-proxy-key: YOUR_KEY'` (كل المسارات عدا `/health`).

---

## 2. ما الذي تغيّر (مقابل v1)

| # | المشكلة في v1 | الإصلاح في v2 |
|---|---|---|
| 1 | حدّ 3 صفحات يُخفي مواسم المسلسلات الطويلة | ترقيم حتى النهاية + إكمال خلفي؛ `/season/tt0096697/39` يعمل |
| 2 | لا كاش | L1 LRU (عدد + بايتات) مع TTL/SWR/stale-if-error؛ إصابة p50 ≈ 1–2ms |
| 3 | `/rating/a/b` يتجاهل المعرّف الثاني | `/rating/:id` لمعرّف واحد؛ الدفعات عبر `/ratings` |
| 4 | «غير موجود» يُعاد 502 | 404 مع `{ok:false, error:"not_found"}` |
| 5 | نداءات مكررة متزامنة | `SingleFlight` لكل مفتاح |
| 6 | 50 عنواناً = 50 نداء | micro-batcher + aliases؛ 50 عنواناً في نداء واحد |
| 7 | دالتان مكررتان لبناء نص الاستعلام | `imdb/queries.js` ثوابت + متغيّرات GraphQL |
| 8 | لا توقف مبكر | يتوقف عند أول موسم أعلى من المطلوب |
| 9 | لا تحقق من season/episode | 400 قبل أي نداء IMDb |
| 10 | `cache-control: no-store` | ETag/304 + `s-maxage` + `stale-while-revalidate` + ضغط br/gzip |
| 11 | `keepAliveTimeout=5s` ⇒ 502 خلف Render | 120s / 125s / 30s |
| 12 | لا إيقاف نظيف | SIGTERM/SIGINT + تفريغ 10s |
| 13 | لا إلغاء عند انفصال العميل | `AbortController` مرتبط بالرد |
| 14 | مقارنة مفتاح غير ثابتة الزمن + تسريب أخطاء | `timingSafeEqual` + رسائل عامة، التفاصيل في السجلّات فقط |
| 15 | لا حدّ معدل/تزامن | token bucket لكل IP + حدّ تزامن عام + `Retry-After` |
| 16 | أي طريقة HTTP مقبولة | GET/HEAD فقط؛ 405 مع `Allow` |
| 17 | لا مقاييس | `/metrics` (Prometheus) + سجلّات JSON + `x-request-id` |
| 18 | لا اختبارات/توثيق | 69 اختباراً + README + `.env.example` + bench |
| 19 | `normVotes`/`ID_RE` غير موثّقين | `^tt\d{5,10}$` + توثيق صريح |

---

## 3. المعمارية

```
HTTP (node:http)
 ├─ Router (جدول ثابت) · GET/HEAD · body limit 4KB
 ├─ Auth (x-proxy-key, timingSafeEqual)
 ├─ Rate limit (token bucket/IP) + حدّ تزامن عام
 └─ Responder (JSON · ETag/304 · br/gzip · cache headers)
Cache (LRU + TTL/SWR/stale-if-error + كاش سلبي + ETag)
Coalescing (SingleFlight + Batcher بنافذة 5ms وحدّ 50)
IMDb Client (مهلات · retry+backoff · failover · circuit breaker · hedging اختياري)
Observability (/metrics · /ready · سجلّات JSON · request-id)
```

الملفات: [`src/config.js`](src/config.js)، [`src/http/`](src/http)، [`src/cache/`](src/cache)،
[`src/coalesce/`](src/coalesce)، [`src/imdb/`](src/imdb)، [`src/routes/`](src/routes)،
[`src/observability/`](src/observability). كل ملف صغير وقابل للاختبار وحده.

### سياسة الكاش

| المفتاح | Fresh | SWR | stale-if-error |
|---|---|---|---|
| `rating:<tt>` | 15 دقيقة | 1 ساعة | 24 ساعة |
| `series:<tt>` (فهرس الحلقات) | 30 دقيقة | 6 ساعات | 24 ساعة |
| `negative:<tt>` | دقيقتان | — | — |

- **SWR:** مدخل منتهي الصلاحية يُعاد فوراً ويُحدَّث في الخلفية (singleflight يمنع التكرار).
- **stale-if-error:** عند فشل IMDb تُخدم النسخة القديمة مع `x-cache: STALE` بدل 502.
- **ETag ضعيف** مبني على بيانات الكاش (لا يتغير بتغير `ms`/`age`)، و`If-None-Match` ⇒ 304.
- ميزانية الذاكرة: `CACHE_MAX_ENTRIES=50k` و`CACHE_MAX_BYTES=64MB` (LRU يفرّغ الأقدم).

---

## 4. عقد الـ API (v2 — متوافق رجعياً)

| المسار | الوصف |
|---|---|
| `GET /health` | liveness فوري بلا IMDb: `{ok, service, version, uptimeSec}` |
| `GET /ready` | جاهزية + فحص IMDb (مخزّن 30s) |
| `GET /metrics` | Prometheus نصّي |
| `GET /verify/:id` | تشخيص وصول IMDb: `{reachable, host, ok, id, rating, votes, ms}` |
| `GET /rating/:id` | تقييم عنوان واحد |
| `GET /ratings?ids=a,b,c` | دفعة حتى 100 (أو 50 لكل نداء IMDb) |
| `POST /ratings` | نفس العقد بجسم `{"ids":[…]}` (حدّ 4KB) |
| `GET /episode/:series/:s/:e` | حلقة |
| `GET /season/:series/:s` | موسم كامل |
| `GET /series/:id` | المسلسل + كل الحلقات + كل المواسم (ردّ واحد مضغوط) |
| `GET /seasons?ids=…` | ملخّصات عدة مسلسلات (بلا كل الحلقات) |
| `POST /warm` | تسخين تقييمات/فهارس مسبقاً: `{"ids":[…],"series":[…]}` |

**كل الحقول القديمة باقية** (`ok, id, rating, votes, source, ms, resolvedId, seriesId, season,
episode, episodes[].{episode,resolvedId,rating,votes}`). الحقول الجديدة إضافية:
`cached, age, batchSize, complete, seasons, episodeCount, errors…`.

### أمثلة ردود

```json
GET /rating/tt0111161
{
  "ok": true, "id": "tt0111161", "rating": 9.3, "votes": 3272265,
  "source": "imdb-graphql", "ms": 312, "cached": false, "age": 0
}
```

```json
GET /ratings?ids=tt0111161,tt0068646
{
  "ok": true,
  "results": [
    { "id": "tt0111161", "ok": true, "rating": 9.3, "votes": 3272265 },
    { "id": "tt0068646", "ok": true, "rating": 9.2, "votes": 2276995 }
  ],
  "batchSize": 2, "ms": 261, "cached": false
}
```

```json
GET /season/tt0944947/1
{
  "ok": true, "seriesId": "tt0944947", "season": 1,
  "episodes": [{ "episode": 1, "resolvedId": "tt1480055", "rating": 8.9, "votes": 83893 }],
  "count": 11, "ms": 0, "cached": true, "age": 3, "complete": true
}
```

### ترويسات الرد

```
cache-control: public, max-age=60, s-maxage=900, stale-while-revalidate=3600
etag: W/"…"
age: 42
x-cache: HIT | MISS | STALE | BYPASS
x-upstream-ms: 0 | 312
x-request-id: 01J…
x-content-type-options: nosniff
content-encoding: br | gzip        (للردود > 1KB)
```

### تغييرات سلوكية مقصودة (يجب إبلاغ المستهلك)

1. «غير موجود» ⇒ **404** بدل 502 (`ok:false, error:"not_found"`).
2. موسم/حلقة غير صالحين ⇒ **400** بدل 404، وبلا نداء IMDb.
3. `/rating/:id` يقبل معرّفاً واحداً؛ الدفعات عبر `/ratings`.
4. `cache-control` لم يعد `no-store`؛ يمكن للمستهلك/CDN الكاش (ETag + 304).
5. حلقة موجودة بلا تقييم ⇒ 404 مع `reason:"episode_unrated"` (توافقاً مع v1).

### تحقق المدخلات

- المعرّفات: `^tt\d{5,10}$` (5–10 أرقام بعد `tt`) — يُرفض `tt1` و`bogus` محلياً بلا نداء IMDb.
- `voteCount` يُنقّى إلى أرقام فقط ويُعاد `null` عند تعذّره؛ التقييم يُقبل فقط إذا كان `number`.
- الموسم `0..99` (0 = حلقات خاصة) والحلقة `0..9999`، والدفعة `1..100` معرّفاً.

### تصنيف الأخطاء

| الحالة | HTTP | `error` |
|---|---|---|
| تقييم موجود | 200 | — |
| `rating:null` / `title:null` | 404 | `not_found` |
| `BAD_USER_INPUT` من IMDb | 400 | `invalid_id` |
| 429 من IMDb | 429 + `Retry-After` | `rate_limited` |
| 5xx/شبكة | 502 | `upstream_error` |
| مهلة | 504 | `timeout` |
| قاطع الدائرة مفتوح | 503 + `Retry-After` | `circuit_open` |
| فشل مع كاش قديم | 200 + `x-cache: STALE` | — |

الرسائل الداخلية (`message`, `snippet`, نص IMDb) **لا تُرسل للعميل**؛ تُسجَّل فقط.

---

## 5. متغيّرات البيئة

كل المتغيّرات موثّقة في [`.env.example`](./.env.example). الأهم:

| المتغيّر | الافتراضي | الأثر |
|---|---|---|
| `PROXY_KEY` | فارغ | مفتاح `x-proxy-key` (فارغ = بلا حماية) |
| `IMDB_HOSTS` | graphql + api.graphql | failover بين المضيفين |
| `RATING_TTL_SEC` | 900 | صلاحية كاش التقييم |
| `SERIES_TTL_SEC` | 1800 | صلاحية فهرس المسلسل |
| `CACHE_MAX_BYTES` | 64MB | ميزانية ذاكرة الكاش |
| `BATCH_WINDOW_MS` / `BATCH_MAX` | 5 / 50 | نافذة وحدّ التجميع |
| `RATE_LIMIT_PER_MIN` | 60 | لكل IP (0 = معطّل) |
| `MAX_CONCURRENT_REQUESTS` | 256 | 503 عند التجاوز |
| `UPSTREAM_CONCURRENCY` | 32 | حدّ النداءات المتزامنة نحو IMDb |
| `ENABLE_HEDGING` | false | طلب ثانٍ بعد 400ms (مضاعفة النداءات) |
| `ALLOW_ORIGIN` | فارغ | CORS للمتصفح |

> **Phase 7:** `GET /seasons` و`POST /warm` منفّذان. كاش L2 المشترك (Redis/Upstash) مؤجَّل
> عمداً كما تسمح الخطة: يحافظ على صفر اعتماديات، وL1 يحقق أهداف §4. عند الحاجة يُضاف عبر
> `s-maxage` أمام Cloudflare أو بعميل Redis صغير.

---

## 6. الاختبارات والقياس

```bash
npm test                         # وحدة + تكامل (خادم IMDb وهمي، بلا شبكة)
node --test --experimental-test-coverage   # تغطية: 91.8% أسطر / 83.8% فروع
node bench/upstream.mjs          # زمن IMDb مباشرةً (شبكة حقيقية)
node bench/load.mjs --scenario=hit --requests=500 --concurrency=50
node bench/load.mjs --scenario=batch50 --requests=20 --concurrency=5
node bench/compare.mjs           # بعد/قبل مقابل bench/baseline.json
```

- **وحدة:** validate، lru، store، loader، singleflight، batcher، ratelimit، series (توقف مبكر/ترقيم/دمج)، client (تصنيف/retry/failover/breaker/timeout).
- **تكامل:** خادم IMDb وهمي + 800 حلقة على 4 صفحات: عقود المسارات، 304، 405، 400/404/429/502/503، ضغط، auth، rate limit، singleflight (10 طلبات = نداء واحد)، إلغاء العميل.
- **فوضى:** 429/500/BAD_USER_INPUT/timeout/قطع اتصال.

### نتائج مقاسة أثناء التنفيذ (هذه الآلة، شبكة حقيقية)

| السيناريو | v1 | v2 |
|---|---|---|
| `/rating` إصابة كاش | غير متاح | **1.2ms** |
| `/rating` أول طلب | ~300–900ms | ~300–900ms + 5ms نافذة (بلا تراجع) |
| 50 عنواناً | ~40s (50 نداء) | **1.22s** (نداء واحد) |
| `/season/tt0096697/1` | 2.13s / 3 صفحات | **0.91s** / صفحة واحدة + إكمال خلفي |
| `/season/tt0096697/35` بعد الإكمال | **404** (خطأ) | **1.4ms** من الكاش، صحيح |
| `/episode` مدخلات خاطئة | 711ms ثم 404 | **<1ms** ثم 400 |

> الأرقام تتغيّر بحسب الشبكة؛ المهم هو **عدد نداءات IMDb** وزمن إصابة الكاش.

---

## 7. النشر على Render

1. **Region: US East (Virginia)** — IMDb منشؤه `us-east-1`.
2. أمر التشغيل: `npm start` (بلا build، بلا اعتماديات).
3. Health check: `/health`.
4. اضبط المتغيّرات من `.env.example` (على الأقل `PROXY_KEY` و`IMDB_HOSTS`).
5. المراقبة: `/metrics` + تنبيهات على:
   - `http_responses_total{status="5xx"}` > 1%
   - نسبة الكاش `cache_hits_total / (cache_hits_total + cache_misses_total)` < 80%
   - `imdb_errors_total` و`imdb_circuit_opened_total`
   - `cache_bytes` قريب من `CACHE_MAX_BYTES`

`SIGTERM` عند النشر: يتوقف استقبال اتصالات جديدة، يُفرَّغ ما يجري حتى 10s، ثم يخرج.

---

## 8. حدود ومسؤوليات

- الخدمة **داخلية غير تجارية**؛ بيانات IMDb تخضع لشروط استخدام IMDb
  (ردّ GraphQL نفسه يحوي `disclaimer` يمنع الاستخدام العام/التجاري وإعادة التوزيع).
- لا تُعاد بيانات IMDb خاماً؛ تُعاد الحقول المطلوبة فقط.
- حدود IMDb المقاسة: `first` بحد أقصى 250، ترتيب الحلقات تصاعدي، كاش `max-age=900`.
- تغييرات مخطط GraphQL تُكشف عبر fixtures في الاختبارات و`/ready`.

## 9. بنية الملفات

```
server.js                  نقطة الدخول + SIGTERM
src/app.js                 تركيب الطبقات (قابل للحقن في الاختبارات)
src/config.js              إعدادات + تحقق
src/http/{handler,request,router,auth,respond,ratelimit,validate,errors}.js
src/cache/{lru,store,loader}.js
src/coalesce/{singleflight,batcher}.js
src/imdb/{client,breaker,semaphore,errors,queries,parse,rating,series,series-index}.js
src/observability/{logger,metrics}.js
src/routes/{index,health,rating,episodes,series,warm,common}.js
test/{unit,integration,fixtures}
bench/{upstream,load,compare}.mjs + baseline.json
```
