/**
 * HTTP Range header parsing for audio streaming (RFC 9110 section 14).
 *
 * Architecture role: browsers' <audio> elements request audio in byte ranges
 * and cannot seek unless the server answers `206 Partial Content`. This pure
 * function decides which bytes the library service sends.
 */

export type RangeResult =
  /** No (usable) Range header: send the whole file with 200. */
  | { kind: 'full' }
  /** Send bytes start..end inclusive with 206. */
  | { kind: 'partial'; start: number; end: number }
  /** Malformed or out-of-bounds range: answer 416. */
  | { kind: 'unsatisfiable' };

/**
 * Parses a `Range` header against a file of `size` bytes.
 *
 * Supported forms (single range only):
 * - `bytes=a-b`  bytes a..b (b is clamped to the last byte)
 * - `bytes=a-`   from a to the end
 * - `bytes=-n`   the last n bytes
 * A list of several ranges is legal HTTP but unused by browsers; the RFC lets a
 * server ignore Range, so those get the full file (200).
 */
export function parseRange(header: string | undefined, size: number): RangeResult {
  if (header === undefined) return { kind: 'full' };
  const value = header.trim();
  if (!value.toLowerCase().startsWith('bytes=')) return { kind: 'unsatisfiable' };
  const spec = value.slice('bytes='.length).trim();
  if (spec.includes(',')) return { kind: 'full' };

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { kind: 'unsatisfiable' };
  const [, first, last] = match;
  if (first === '' && last === '') return { kind: 'unsatisfiable' };
  if (size === 0) return { kind: 'unsatisfiable' };

  if (first === '') {
    // Suffix range: the final `n` bytes (the whole file if n >= size).
    const length = Number(last);
    if (!Number.isSafeInteger(length) || length === 0) return { kind: 'unsatisfiable' };
    return { kind: 'partial', start: Math.max(0, size - length), end: size - 1 };
  }

  const start = Number(first);
  // A range must start inside the file.
  if (!Number.isSafeInteger(start) || start >= size) return { kind: 'unsatisfiable' };
  if (last === '') return { kind: 'partial', start, end: size - 1 };

  // Number() of a digit string is always >= 0; huge values simply clamp below.
  const end = Number(last);
  if (end < start) return { kind: 'unsatisfiable' };
  // An end past the file is allowed and means "to the end".
  return { kind: 'partial', start, end: Math.min(end, size - 1) };
}
