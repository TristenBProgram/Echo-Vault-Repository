/**
 * API gateway - HTTP server.
 *
 * Architecture role: the single public entry point of the backend (port
 * 4000). Built on bare node:http (not Express) so request and response bodies
 * stay untouched streams for the proxy. Responsibilities, in order:
 *   1. CORS (preflight answers + headers on every response)
 *   2. GET /api/v1/health - aggregated health of all services
 *   3. POST /internal/events - the event bus
 *   4. /api/v1/{tracks,recents,scans,playlists,recommendations}* - reverse proxy
 *   5. anything else - 404 JSON
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { errorBody } from '../shared/errors';
import { API_BASE } from '../shared/http';
import { describeError, type Logger } from '../shared/logger';
import { routeFor, type GatewayConfig, type ServiceName } from './config';
import { answerPreflight, corsHeaders } from './cors';
import { dispatchEvent } from './eventBus';
import { proxyRequest } from './proxy';

const HEALTH_TIMEOUT_MS = 2000;
const MAX_EVENT_BYTES = 64 * 1024;
const EVENT_TYPE = /^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)*$/;

/** Sends a JSON response with CORS headers. */
function sendJson(res: ServerResponse, status: number, body: unknown, cors: Record<string, string>): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

/** Asks one service for its health; any failure or non-200 counts as down. */
async function probe(url: string): Promise<'up' | 'down'> {
  try {
    const res = await fetch(new URL(`${API_BASE}/health`, url), { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    await res.body?.cancel();
    return res.ok ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

/** Reads a small request body, rejecting anything over `limit` bytes. */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        // Stop buffering but keep draining so the 413 can still be written.
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(size > limit ? 'too_large' : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Handles `POST /internal/events`: validates `{ type, payload }`, answers
 * 202 immediately, and fans the event out to subscribers.
 */
async function handleEvent(req: IncomingMessage, res: ServerResponse, config: GatewayConfig, cors: Record<string, string>, logger: Logger) {
  if (Number(req.headers['content-length'] ?? 0) > MAX_EVENT_BYTES) {
    res.setHeader('Connection', 'close');
    return sendJson(res, 413, errorBody('payload_too_large', `Events must be at most ${MAX_EVENT_BYTES} bytes`), cors);
  }
  const raw = await readBody(req, MAX_EVENT_BYTES);
  if (raw === 'too_large') {
    return sendJson(res, 413, errorBody('payload_too_large', `Events must be at most ${MAX_EVENT_BYTES} bytes`), cors);
  }
  let event: unknown;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return sendJson(res, 400, errorBody('invalid_json', 'Request body is not valid JSON'), cors);
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    return sendJson(res, 400, errorBody('validation_error', 'Event must be a JSON object'), cors);
  }
  const { type, payload } = event as Record<string, unknown>;
  if (typeof type !== 'string' || type.length > 100 || !EVENT_TYPE.test(type)) {
    return sendJson(res, 400, errorBody('validation_error', 'type must be a dotted lowercase event name'), cors);
  }
  if (payload !== undefined && (payload === null || typeof payload !== 'object' || Array.isArray(payload))) {
    return sendJson(res, 400, errorBody('validation_error', 'payload must be a JSON object'), cors);
  }
  const subscribers = dispatchEvent({ type, payload: payload ?? {} }, config, logger);
  sendJson(res, 202, { status: 'accepted', type, subscribers }, cors);
}

/**
 * Creates the gateway server (not yet listening). `config` is read on every
 * request, so its service URLs may be changed after creation.
 */
export function createGateway(config: GatewayConfig, logger: Logger): Server {
  return createServer((req, res) => {
    const started = process.hrtime.bigint();
    const url = new URL(req.url ?? '/', 'http://gateway.local');
    const method = req.method ?? 'GET';
    const cors = corsHeaders(config.corsOrigin);

    // Structured access log, written once the response is done (or aborted).
    res.on('close', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info('request', {
        method,
        path: url.pathname,
        status: res.statusCode,
        ms: Math.round(ms * 10) / 10,
        ...(res.writableFinished ? {} : { aborted: true }),
      });
    });

    const fail = (error: unknown) => {
      logger.error('gateway error', { path: url.pathname, error: describeError(error) });
      if (!res.headersSent) sendJson(res, 500, errorBody('internal_error', 'Internal gateway error'), cors);
      else res.destroy();
    };

    try {
      // 1. Preflight requests are answered by the gateway for any path.
      if (method === 'OPTIONS') return answerPreflight(res, config.corsOrigin);

      // 2. GET /api/v1/health -> 200 { status: 'ok'|'degraded', services: { name: 'up'|'down' } }
      if (url.pathname === `${API_BASE}/health` && (method === 'GET' || method === 'HEAD')) {
        const names = Object.keys(config.services) as ServiceName[];
        Promise.all(names.map(name => probe(config.services[name])))
          .then(states => {
            const services = Object.fromEntries(names.map((name, i) => [name, states[i]]));
            const status = states.every(state => state === 'up') ? 'ok' : 'degraded';
            sendJson(res, 200, { status, services }, cors);
          })
          .catch(fail);
        return;
      }

      // 3. POST /internal/events  body { type, payload } -> 202 | 400 | 413
      if (url.pathname === '/internal/events') {
        if (method !== 'POST') return sendJson(res, 405, errorBody('method_not_allowed', 'Use POST'), { ...cors, Allow: 'POST' });
        handleEvent(req, res, config, cors, logger).catch(fail);
        return;
      }

      // 4. Proxy to the owning service (streams both ways; 502 if it is down).
      const service = routeFor(url.pathname);
      if (service) return proxyRequest(req, res, config.services[service], service, cors, logger);

      // 5. Unknown path.
      req.resume();
      sendJson(res, 404, errorBody('not_found', `No route for ${method} ${url.pathname}`), cors);
    } catch (error) {
      fail(error);
    }
  });
}
