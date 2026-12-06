/**
 * Express plumbing shared by the three domain services.
 *
 * Architecture role: every service is layered as routes -> service logic ->
 * store. This module provides the outer shell around the route layer:
 * request logging, the health endpoint, JSON body parsing, the 404 fallback,
 * the JSON error handler, and the process entry point (`runService`) that
 * reads PORT / DATA_DIR / GATEWAY_URL, listens, and shuts down cleanly.
 */
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { createServer, Server as HttpServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorBody, HttpError } from './errors';
import { createLogger, describeError, type Logger } from './logger';

/** Base path of every REST endpoint (services and gateway). */
export const API_BASE = '/api/v1';

/** Maximum JSON body size for metadata endpoints. */
const JSON_LIMIT = '1mb';

/** Root of the `services/` folder, independent of the current directory. */
export const SERVICES_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Options every service factory receives. */
export type ServiceOptions = {
  /** Directory this service owns for its data. */
  dataDir: string;
  /** Base URL of the gateway, whose event bus receives published events. */
  gatewayUrl: string;
  logger?: Logger;
};

/**
 * Wraps an async route handler so a rejected promise reaches the error
 * middleware (Express 4 does not do this by itself).
 */
export function asyncRoute(handler: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch(next);
  };
}

/**
 * Creates an Express app with logging, JSON parsing and `GET /api/v1/health`.
 * Mount the service's routers on it, then call `finishApp`.
 */
export function createBaseApp(service: string, logger: Logger): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);

  // Structured request log: one line per request when the response ends.
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('close', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info('request', {
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        ms: Math.round(ms * 10) / 10,
        ...(res.writableFinished ? {} : { aborted: true }),
      });
    });
    next();
  });

  // Only `application/json` bodies are parsed; audio uploads stay a raw stream.
  app.use(express.json({ limit: JSON_LIMIT, strict: false }));

  // GET /api/v1/health -> 200 { status: 'ok', service }. Used by the gateway.
  app.get(`${API_BASE}/health`, (_req, res) => {
    res.json({ status: 'ok', service });
  });
  return app;
}

/** Adds the 404 fallback and the JSON error handler. Call after all routes. */
export function finishApp(app: Express, logger: Logger): Express {
  app.use((req, res) => {
    res.status(404).json(errorBody('not_found', `No route for ${req.method} ${req.path}`));
  });

  // Express recognises error middleware by its four parameters.
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      // A streamed response already started: the only honest signal left is to cut it.
      logger.error('error after response started', { path: req.path, error: describeError(error) });
      res.destroy();
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).set(error.headers).json(errorBody(error.code, error.message));
      return;
    }
    // Errors raised by body-parser carry a `type` and a status.
    const type = (error as { type?: string } | null)?.type;
    if (type === 'entity.too.large') {
      res.status(413).json(errorBody('payload_too_large', `JSON body exceeds ${JSON_LIMIT}`));
      return;
    }
    if (type === 'entity.parse.failed') {
      res.status(400).json(errorBody('invalid_json', 'Request body is not valid JSON'));
      return;
    }
    if (type && typeof (error as { status?: unknown }).status === 'number') {
      const status = (error as { status: number }).status;
      res.status(status).json(errorBody('bad_request', describeError(error)));
      return;
    }
    logger.error('unhandled error', { method: req.method, path: req.path, error: describeError(error) });
    res.status(500).json(errorBody('internal_error', 'Internal server error'));
  });
  return app;
}

/** A listening server plus its base URL and a close function. */
export type Running = { server: Server; url: string; close(): Promise<void> };

/**
 * Listens on `port` (0 = ephemeral) and resolves with the base URL.
 * Accepts an Express app (wrapped in a node:http server) or a ready server.
 */
export function listen(handler: Express | Server, port: number, host = '127.0.0.1'): Promise<Running> {
  const server = handler instanceof HttpServer ? handler : createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolve({
        server,
        url: `http://${host}:${actualPort}`,
        close: () =>
          new Promise<void>(done => {
            server.close(() => done());
            // Drop idle keep-alive sockets so close() resolves promptly.
            server.closeAllConnections();
          }),
      });
    });
  });
}

/**
 * Process entry point for a service: reads its environment, builds the app,
 * listens, and closes gracefully on SIGINT/SIGTERM.
 *
 * Environment: `PORT` (default `defaultPort`), `DATA_DIR` (default
 * `services/data/<name>`), `GATEWAY_URL` (default http://localhost:4000).
 */
export async function runService(
  name: string,
  defaultPort: number,
  create: (options: Required<ServiceOptions>) => Promise<Express>,
): Promise<void> {
  const logger = createLogger(name);
  const port = Number(process.env.PORT ?? defaultPort);
  const dataDir = path.resolve(process.env.DATA_DIR ?? path.join(SERVICES_ROOT, 'data', name));
  const gatewayUrl = process.env.GATEWAY_URL ?? 'http://localhost:4000';
  try {
    const app = await create({ dataDir, gatewayUrl, logger });
    const running = await listen(app, port, process.env.HOST ?? '127.0.0.1');
    logger.info('listening', { url: running.url, dataDir });
    const shutdown = (signal: string) => {
      logger.info('shutting down', { signal });
      running.close().then(() => process.exit(0));
      // Never hang on a stuck connection.
      setTimeout(() => process.exit(0), 3000).unref();
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    logger.error('failed to start', { error: describeError(error) });
    process.exit(1);
  }
}
