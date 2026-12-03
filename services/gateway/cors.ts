/**
 * API gateway - CORS.
 *
 * Architecture role: the Expo web app runs on another origin (e.g. the Metro
 * dev server), so the browser needs CORS headers. Only the gateway adds them;
 * services stay CORS-unaware. Content-Range / Accept-Ranges must be exposed or
 * the web player cannot read them for seeking.
 */
import type { ServerResponse } from 'node:http';

const ALLOW_METHODS = 'GET,PUT,POST,PATCH,DELETE,OPTIONS';
const ALLOW_HEADERS = 'Content-Type, Range';
const EXPOSE_HEADERS = 'Content-Range, Accept-Ranges, Content-Length';

/** Headers sent on every gateway response. */
export function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Expose-Headers': EXPOSE_HEADERS,
    ...(origin === '*' ? {} : { Vary: 'Origin' }),
  };
}

/** Answers a CORS preflight (`OPTIONS`) with 204 and the allowed methods/headers. */
export function answerPreflight(res: ServerResponse, origin: string): void {
  res.writeHead(204, {
    ...corsHeaders(origin),
    'Access-Control-Allow-Methods': ALLOW_METHODS,
    'Access-Control-Allow-Headers': ALLOW_HEADERS,
    'Access-Control-Max-Age': '600',
    'Content-Length': '0',
  });
  res.end();
}
