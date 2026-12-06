/**
 * HTTP error model shared by every service and the gateway.
 *
 * Architecture role: the route layer and the service-logic layer throw
 * `HttpError`s; one error-handling middleware per service turns them into the
 * contract's JSON shape `{ "error": { "code", "message" } }`. Keeping the
 * shape here guarantees every service (and the gateway) fails the same way.
 */

/** JSON body of every error response. */
export type ErrorBody = { error: { code: string; message: string } };

/** An error that already knows its HTTP status and machine-readable code. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra response headers (e.g. `Content-Range` on a 416). */
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Builds the contract's error JSON body. */
export function errorBody(code: string, message: string): ErrorBody {
  return { error: { code, message } };
}

/** 400: the request is malformed or fails validation. */
export function badRequest(message: string, code = 'validation_error'): HttpError {
  return new HttpError(400, code, message);
}

/** 404: the addressed resource does not exist. */
export function notFound(message: string, code = 'not_found'): HttpError {
  return new HttpError(404, code, message);
}

/** 413: the request body is larger than the service accepts. */
export function payloadTooLarge(message: string): HttpError {
  return new HttpError(413, 'payload_too_large', message);
}

/** 502: a service this request depends on could not be reached. */
export function badGateway(message: string, code = 'upstream_unavailable'): HttpError {
  return new HttpError(502, code, message);
}
