// نقطة الدخول: إعدادات + خادم HTTP + إشارات إيقاف نظيف.
import http from 'node:http';
import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';
import { createLogger } from './src/observability/logger.js';

const config = loadConfig();
const logger = createLogger({ logLevel: config.logLevel, service: config.service });
const app = createApp({ config, logger });
const server = http.createServer(app.handler);

server.keepAliveTimeout = config.keepAliveTimeoutMs;
server.headersTimeout = config.headersTimeoutMs;
server.requestTimeout = config.requestTimeoutMs;

server.listen(config.port, () => {
  logger.info(
    { port: config.port, version: config.version, hosts: config.imdbHosts, logLevel: config.logLevel },
    'imdb-live-proxy listening',
  );
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, graceMs: config.shutdownGraceMs }, 'shutting down');
  const force = setTimeout(() => {
    logger.warn({}, 'shutdown grace elapsed, closing remaining connections');
    server.closeAllConnections?.();
    process.exit(0);
  }, config.shutdownGraceMs);
  force.unref();

  server.close(() => {
    clearTimeout(force);
    app.close().finally(() => {
      logger.info({}, 'shutdown complete');
      process.exit(0);
    });
  });
  server.closeIdleConnections?.();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('unhandledRejection', (err) => logger.error({ error: err?.message ?? String(err) }, 'unhandled rejection'));
