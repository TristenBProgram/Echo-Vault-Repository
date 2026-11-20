/**
 * Path safety for local files (CWE-59: Improper Link Resolution Before File
 * Access, and the related CWE-22 path traversal).
 *
 * Expo's file API cannot detect symbolic links or resolve a file's real path,
 * so the app defends at the URI level instead: before it copies or deletes a
 * file, the file's URI must stay inside a folder the app owns. Pure functions
 * with no Expo imports, so they are unit tested without a phone.
 */

const FILE_SCHEME = 'file://';

/** Encoded `.`, `/` or `\` left after one decode means double encoding: a trick. */
const ENCODED_SEPARATOR = /%(2e|2f|5c)/i;

/**
 * Resolves `.` and `..` in a file:// URI and returns a canonical form, or null
 * if the URI is not a plain local file path or tries to climb above the root.
 */
export function normalizeFileUri(uri: string): string | null {
  if (typeof uri !== 'string' || !uri.startsWith(FILE_SCHEME)) return null;

  let path: string;
  try {
    path = decodeURIComponent(uri.slice(FILE_SCHEME.length));
  } catch {
    return null; // malformed percent-encoding
  }
  if (!path.startsWith('/') || path.includes('\0') || path.includes('\\') ||
    ENCODED_SEPARATOR.test(path)) {
    return null;
  }

  const segments: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (!segments.length) return null; // would escape the file system root
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return `${FILE_SCHEME}/${segments.join('/')}`;
}

/** True only if `candidateUri` is a file strictly inside `folderUri`. */
export function isInsideFolder(folderUri: string, candidateUri: string): boolean {
  const folder = normalizeFileUri(folderUri);
  const candidate = normalizeFileUri(candidateUri);
  if (!folder || !candidate || folder === `${FILE_SCHEME}/`) return false;
  return candidate.startsWith(`${folder}/`);
}
