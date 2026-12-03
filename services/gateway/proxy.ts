/**
 * API gateway - streaming reverse proxy.
 *
 * Architecture role: forwards public /api/v1 requests to the owning service.
 * Bodies are piped, never buffered, in both directions: a 200 MB audio upload
 * or a ranged audio download flows through in chunks with backpressure, and
 * `Range` / `Content-Range` headers pass through untouched, so the browser
 * can seek as if it talked to the library service directly.
 */
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { errorBody } from '../shared/errors';
import { describeError, type Logger } from '../shared/logger';

// Hop-by-hop headers describe one connection, not the message (RFC 9110
// section 7.6.1), so a proxy must not forward them. Node re-adds framing
// (chunked encoding) itself when a body has no Content-Length.
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'host',
]);

// Reuse connections to the services instead of a TCP handshake per request.
const agent = new http.Agent({ keepAlive: true });

/** Copies end-to-end headers only (also honours a `Connection: x` header list). */
function forwardable(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  const listed = new Set(
    String(headers.connection ?? '').split(',').map(name => name.trim().toLowerCase()).filter(Boolean),
  );
  const out: IncomingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!HOP_BY_HOP.has(name) && !listed.has(name) && value !== undefined) out[name] = value;
  }
  return out;
}

/** Strips any CORS headers a service might send; the gateway owns CORS. */
function withoutCors(headers: IncomingHttpHeaders): IncomingHttpHeaders {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith('access-control-')));
}

/**
 * Proxies `req` to `targetBase` (same path and query) and streams the answer
 * back with `extraHeaders` (CORS) added. Answers 502 JSON when the service is
 * unreachable before a response starts.
 */
export function proxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  targetBase: string,
  serviceName: string,
  extraHeaders: Record<string, string>,
  logger: Logger,
): void {
  const target = new URL(req.url ?? '/', targetBase);
  const headers = forwardable(req.headers);
  headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress].filter(Boolean).join(', ');
  headers['x-forwarded-host'] = req.headers.host ?? '';
  headers['x-forwarded-proto'] = 'http';

  const upstream = http.request(
    {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: req.method,
      headers,
      agent,
    },
    upstreamRes => {
      // Status and end-to-end headers are relayed verbatim (incl. 206 and
      // Content-Range), then the body is piped with backpressure.
      res.writeHead(upstreamRes.statusCode ?? 502, { ...withoutCors(forwardable(upstreamRes.headers)), ...extraHeaders });
      upstreamRes.pipe(res);
      upstreamRes.on('error', () => res.destroy());
    },
  );

  upstream.on('error', error => {
    if (res.headersSent) {
      // Mid-stream failure: the status line is gone, so cut the connection.
      res.destroy();
      return;
    }
    logger.warn('upstream unreachable', { service: serviceName, error: describeError(error) });
    const body = JSON.stringify(errorBody('service_unavailable', `The ${serviceName} service is unavailable`));
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...extraHeaders });
    res.end(body);
  });

  // If the browser disconnects (e.g. seeks away mid-download), stop the upstream request too.
  res.on('close', () => {
    if (!res.writableFinished) upstream.destroy();
  });

  // Stream the request body (e.g. an audio upload) straight to the service.
  req.pipe(upstream);
}
