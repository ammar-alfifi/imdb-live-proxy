// إعدادات الوسيط: قيم افتراضية آمنة + قراءة من البيئة + تحقّق مبكر.
const DEFAULTS = {
  port: 3000,
  proxyKey: '',
  logLevel: 'info',
  cacheMaxEntries: 50_000,
  cacheMaxBytes: 64 * 1024 * 1024,
  ratingTtlSec: 900,
  seriesTtlSec: 1800,
  swrSec: 3600,
  seriesSwrSec: 6 * 3600,
  negativeTtlSec: 120,
  staleIfErrorSec: 24 * 3600,
  batchWindowMs: 5,
  batchMax: 50,
  ratingTimeoutMs: 6000,
  pageTimeoutMs: 10_000,
  totalTimeoutMs: 25_000,
  upstreamRetries: 1,
  upstreamConcurrency: 32,
  rateLimitPerMin: 60,
  maxConcurrentRequests: 256,
  bodyLimitBytes: 4096,
  allowOrigin: '',
  trustProxy: true,
  enableHedging: false,
  hedgeDelayMs: 400,
  imdbHosts: ['https://graphql.imdb.com/', 'https://api.graphql.imdb.com/'],
  episodePageSize: 250,
  maxEpisodes: 20_000,
  maxBatchIds: 100,
  backgroundSeriesLimit: 2,
  breakerFailures: 5,
  breakerWindowMs: 10_000,
  breakerOpenMs: 30_000,
  keepAliveTimeoutMs: 120_000,
  headersTimeoutMs: 125_000,
  requestTimeoutMs: 30_000,
  shutdownGraceMs: 10_000,
};

const INT_ENV = {
  PORT: 'port',
  CACHE_MAX_ENTRIES: 'cacheMaxEntries',
  CACHE_MAX_BYTES: 'cacheMaxBytes',
  RATING_TTL_SEC: 'ratingTtlSec',
  SERIES_TTL_SEC: 'seriesTtlSec',
  SWR_SEC: 'swrSec',
  SERIES_SWR_SEC: 'seriesSwrSec',
  NEGATIVE_TTL_SEC: 'negativeTtlSec',
  STALE_IF_ERROR_SEC: 'staleIfErrorSec',
  BATCH_WINDOW_MS: 'batchWindowMs',
  BATCH_MAX: 'batchMax',
  RATING_TIMEOUT_MS: 'ratingTimeoutMs',
  PAGE_TIMEOUT_MS: 'pageTimeoutMs',
  TOTAL_TIMEOUT_MS: 'totalTimeoutMs',
  UPSTREAM_RETRIES: 'upstreamRetries',
  UPSTREAM_CONCURRENCY: 'upstreamConcurrency',
  RATE_LIMIT_PER_MIN: 'rateLimitPerMin',
  MAX_CONCURRENT_REQUESTS: 'maxConcurrentRequests',
  BODY_LIMIT_BYTES: 'bodyLimitBytes',
  HEDGE_DELAY_MS: 'hedgeDelayMs',
  MAX_EPISODES: 'maxEpisodes',
  MAX_BATCH_IDS: 'maxBatchIds',
  BREAKER_FAILURES: 'breakerFailures',
  BREAKER_OPEN_MS: 'breakerOpenMs',
  KEEPALIVE_TIMEOUT_MS: 'keepAliveTimeoutMs',
  HEADERS_TIMEOUT_MS: 'headersTimeoutMs',
  REQUEST_TIMEOUT_MS: 'requestTimeoutMs',
  SHUTDOWN_GRACE_MS: 'shutdownGraceMs',
};
const INT_MIN = { port: 0, cacheMaxEntries: 1, cacheMaxBytes: 1024, batchMax: 1, maxBatchIds: 1 };
const LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error', 'silent']);

function toInt(name, raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < (INT_MIN[name] ?? 0)) {
    throw new Error(`invalid env value for ${name}: ${raw}`);
  }
  return n;
}

/** يبني كائن إعداد مجمّد من متغيّرات البيئة (قابل للاختبار بتمرير env). */
export function loadConfig(env = process.env) {
  const config = { ...DEFAULTS };
  for (const [envName, key] of Object.entries(INT_ENV)) {
    config[key] = toInt(key, env[envName], DEFAULTS[key]);
  }
  if (env.PROXY_KEY !== undefined) config.proxyKey = String(env.PROXY_KEY);
  if (env.LOG_LEVEL !== undefined) {
    const level = String(env.LOG_LEVEL).toLowerCase();
    if (!LOG_LEVELS.has(level)) throw new Error(`invalid LOG_LEVEL: ${level}`);
    config.logLevel = level;
  }
  if (env.ALLOW_ORIGIN !== undefined) config.allowOrigin = String(env.ALLOW_ORIGIN);
  if (env.TRUST_PROXY !== undefined) config.trustProxy = /^(1|true|yes|on)$/i.test(env.TRUST_PROXY);
  if (env.ENABLE_HEDGING !== undefined) config.enableHedging = /^(1|true|yes|on)$/i.test(env.ENABLE_HEDGING);
  if (env.IMDB_HOSTS) {
    const hosts = env.IMDB_HOSTS.split(',').map((h) => h.trim()).filter(Boolean);
    if (!hosts.length) throw new Error('IMDB_HOSTS must contain at least one host');
    for (const h of hosts) new URL(h); // يرمي على مضيف غير صالح
    config.imdbHosts = hosts.map((h) => (h.endsWith('/') ? h : `${h}/`));
  }
  config.version = env.npm_package_version || '2.0.0';
  config.service = 'imdb-live-proxy';
  return Object.freeze(config);
}
