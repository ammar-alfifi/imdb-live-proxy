// أدوات مساعدة لاختبارات التكامل: إعدادات معزولة + خادم وسيط على منفذ عشوائي.
import http from 'node:http';
import { loadConfig } from '../../src/config.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/observability/logger.js';

export const silentLogger = createLogger({ logLevel: 'silent' });

export function makeConfig(imdbUrl, overrides = {}) {
  return {
    ...loadConfig({}),
    imdbHosts: [imdbUrl],
    rateLimitPerMin: 0,
    batchWindowMs: 1,
    upstreamRetries: 0,
    proxyKey: '',
    ...overrides,
  };
}

export async function startProxy(config) {
  const app = createApp({ config, logger: silentLogger });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    app,
    server,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      await app.close();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
