/**
 * Input validation helpers used by every route layer.
 *
 * Architecture role: routes validate and narrow untrusted input (path params,
 * JSON bodies, query strings) here before calling the service-logic layer, so
 * service logic only ever sees well-typed values. Every failure is a 400
 * `HttpError` with a message naming the offending field.
 *
 * Ids are client-chosen strings (the app uses file:// and content:// URIs),
 * so they are validated strictly and must never be used to build file paths
 * directly; use `idToFileName` instead (see the CWE-59 note there).
 */
import { createHash } from 'node:crypto';
import { badRequest } from './errors';

/** Longest id the services accept. */
export const MAX_ID_LENGTH = 200;

// C0 controls, DEL and C1 controls. They have no business in an id and can
// corrupt logs or headers.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

/** A JSON object body, as handed over by the JSON body parser. */
export type JsonObject = Record<string, unknown>;

/**
 * Validates a client-chosen id (already URL-decoded by Express when it came
 * from the path). Rejects empty, over-long and control-character ids.
 */
export function parseId(value: unknown, field = 'id'): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw badRequest(`${field} must be a non-empty string`, 'invalid_id');
  }
  if (value.length > MAX_ID_LENGTH) {
    throw badRequest(`${field} must be at most ${MAX_ID_LENGTH} characters`, 'invalid_id');
  }
  if (CONTROL_CHARS.test(value)) {
    throw badRequest(`${field} must not contain control characters`, 'invalid_id');
  }
  return value;
}

/**
 * Maps an id to a safe file name. The id is hashed (SHA-256, hex), so the
 * result only contains [0-9a-f]: no `/`, `..`, NUL or symlink tricks can reach
 * the file system, whatever the client sent (CWE-22 / CWE-59).
 */
export function idToFileName(id: string): string {
  return createHash('sha256').update(id, 'utf8').digest('hex');
}

/** Requires the body to be a plain JSON object (not an array or primitive). */
export function requireObject(value: unknown, what = 'request body'): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest(`${what} must be a JSON object`);
  }
  return value as JsonObject;
}

type StringRules = { max?: number; allowEmpty?: boolean };

/** Reads a required string field; trims nothing, rejects empty unless allowed. */
export function requireString(body: JsonObject, field: string, rules: StringRules = {}): string {
  const value = body[field];
  const max = rules.max ?? 1000;
  if (typeof value !== 'string') throw badRequest(`${field} must be a string`);
  if (!rules.allowEmpty && value.trim().length === 0) throw badRequest(`${field} must not be empty`);
  if (value.length > max) throw badRequest(`${field} must be at most ${max} characters`);
  if (CONTROL_CHARS.test(value)) throw badRequest(`${field} must not contain control characters`);
  return value;
}

/** Reads an optional string field (`undefined` when absent). */
export function optionalString(body: JsonObject, field: string, rules: StringRules = {}): string | undefined {
  return body[field] === undefined ? undefined : requireString(body, field, rules);
}

type NumberRules = { min?: number; max?: number; integer?: boolean };

/** Reads a required finite number field within the given bounds. */
export function requireNumber(body: JsonObject, field: string, rules: NumberRules = {}): number {
  const value = body[field];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw badRequest(`${field} must be a finite number`);
  }
  if (rules.integer && !Number.isInteger(value)) throw badRequest(`${field} must be an integer`);
  if (rules.min !== undefined && value < rules.min) throw badRequest(`${field} must be >= ${rules.min}`);
  if (rules.max !== undefined && value > rules.max) throw badRequest(`${field} must be <= ${rules.max}`);
  return value;
}

/** Reads a required field that must be one of `allowed`. */
export function requireEnum<T extends string>(body: JsonObject, field: string, allowed: readonly T[]): T {
  const value = body[field];
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw badRequest(`${field} must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

/** Reads a required array of ids, removing duplicates while keeping order. */
export function requireIdArray(body: JsonObject, field: string, maxItems = 10_000): string[] {
  const value = body[field];
  if (!Array.isArray(value)) throw badRequest(`${field} must be an array of ids`);
  if (value.length > maxItems) throw badRequest(`${field} must have at most ${maxItems} items`);
  return [...new Set(value.map((id, index) => parseId(id, `${field}[${index}]`)))];
}

/**
 * Parses an optional integer query parameter. Express gives strings (or
 * arrays when repeated), so anything but a plain decimal integer is a 400.
 */
export function queryInt(value: unknown, field: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) throw badRequest(`${field} must be an integer`);
  const parsed = Number(value);
  if (parsed < min || parsed > max) throw badRequest(`${field} must be between ${min} and ${max}`);
  return parsed;
}
