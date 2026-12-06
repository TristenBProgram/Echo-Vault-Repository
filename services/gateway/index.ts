/**
 * API gateway - process entry point (default port 4000).
 *
 * The only public entry point: reverse proxy + CORS + health + event bus.
 * Env: PORT, LIBRARY_URL, PLAYLIST_URL, RECOMMENDATION_URL, CORS_ORIGIN,
 * HOST, LOG_LEVEL.
 */
import { listen } from '../shared/http';
import { createLogger, describeError } from '../shared/logger';
import { configFromEnv } from './config';
import { createGateway } from './server';

const logger = createLogger('gateway');
const config = configFromEnv();

listen(createGateway(config, logger), Number(process.env.PORT ?? 4000), process.env.HOST ?? '127.0.0.1')
  .then(running => {
    logger.info('listening', { url: running.url, services: config.services });
    const shutdown = (signal: string) => {
      logger.info('shutting down', { signal });
      running.close().then(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  })
  .catch(error => {
    logger.error('failed to start', { error: describeError(error) });
    process.exit(1);
  });
