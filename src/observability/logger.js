// سجلّات JSON مهيكلة إلى stdout (يلتقطها Render) بمستويات LOG_LEVEL.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger({ logLevel = 'info', service = 'imdb-live-proxy', stream = process.stdout, now = Date.now } = {}) {
  const threshold = LEVELS[logLevel] ?? LEVELS.info;

  function write(level, fields, message) {
    if (LEVELS[level] < threshold) return;
    const line = { ts: new Date(now()).toISOString(), level, service, msg: message, ...fields };
    stream.write(`${JSON.stringify(line)}\n`);
  }

  return {
    level: logLevel,
    enabled: (level) => LEVELS[level] >= threshold,
    debug: (fields, msg = '') => write('debug', fields, msg),
    info: (fields, msg = '') => write('info', fields, msg),
    warn: (fields, msg = '') => write('warn', fields, msg),
    error: (fields, msg = '') => write('error', fields, msg),
    child: (base) => {
      const parent = createLogger({ logLevel, service, stream, now });
      const merge = (level) => (fields, msg) => parent[level]({ ...base, ...fields }, msg);
      return {
        level: logLevel,
        enabled: parent.enabled,
        debug: merge('debug'),
        info: merge('info'),
        warn: merge('warn'),
        error: merge('error'),
        child: (more) => parent.child({ ...base, ...more }),
      };
    },
  };
}
