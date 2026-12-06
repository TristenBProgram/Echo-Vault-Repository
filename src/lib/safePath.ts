/**
 * Path safety for local files (CWE-59: Improper Link Resolution Before File
 * Access, and the related CWE-22 path traversal).
 *
 * This is the ONE shared "is this path allowed?" check for the app. Every
 * place that copies, deletes or scans files (scanner.ts, audioFileManager.ts)
 * calls these helpers instead of writing its own string checks, so a fix here
 * protects every caller.
 *
 * Expo's file API cannot detect symbolic links or resolve a file's real path,
 * so for file:// URIs the app defends at the URI level: before it copies or
 * deletes a file, the file's URI must stay inside a folder the app owns. The
 * scanner (AudioFileManager) additionally resolves real paths through its
 * FileSystemPort and runs the result through the same containment check.
 *
 * Pure functions with no Expo imports, so they are unit tested without a phone.
 */

const FILE_SCHEME = 'file://';

/** Encoded `.`, `/` or `\` left after one decode means double encoding: a trick. */
const ENCODED_SEPARATOR = /%(2e|2f|5c)/i;

/**
 * Canonicalises an absolute POSIX path: collapses repeated `/`, removes `.`,
 * resolves `..`, and drops any trailing slash.
 *
 * Returns null for anything that is not a plain absolute path: relative paths,
 * null bytes (which truncate paths in native code), backslashes (Windows-style
 * separators that a POSIX check would not see), or `..` that climbs above `/`.
 * Rejecting instead of "fixing" these keeps the rule simple: odd paths are
 * never trusted.
 */
export function normalizePosixPath(path: string): string | null {
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  if (path.includes('\0') || path.includes('\\')) return null;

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
  return `/${segments.join('/')}`;
}

/**
 * True only if `candidate` is strictly inside `folder` (both absolute POSIX
 * paths). The folder itself and the file system root never count: an approved
 * folder of `/` would approve everything.
 */
export function isPathInside(folder: string, candidate: string): boolean {
  const root = normalizePosixPath(folder);
  const target = normalizePosixPath(candidate);
  if (!root || !target || root === '/') return false;
  // The trailing "/" stops "/music-backup" from matching the folder "/music".
  return target.startsWith(`${root}/`);
}

/**
 * True if `candidate` is inside ANY of the approved folders. Used by the
 * scanner so the approved-folder list is checked in exactly one way.
 */
export function isInsideAnyFolder(folders: readonly string[], candidate: string): boolean {
  return folders.some((folder) => isPathInside(folder, candidate));
}

/**
 * True if `candidate` IS one of the approved folders or is inside one. Used
 * for the folder a scan starts from, which may be an approved root itself.
 */
export function isAtOrInsideAnyFolder(folders: readonly string[], candidate: string): boolean {
  const target = normalizePosixPath(candidate);
  if (!target) return false;
  const isApprovedRoot = folders.some((folder) => {
    const root = normalizePosixPath(folder);
    return root !== null && root !== '/' && root === target;
  });
  return isApprovedRoot || isInsideAnyFolder(folders, target);
}

/** Joins a child name onto a folder path, refusing names that are not one plain segment. */
export function joinPosixPath(folder: string, name: string): string | null {
  // A directory entry name must never contain a separator or be "." / "..":
  // a crafted name like "../../etc" would otherwise walk out of the folder.
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    return null;
  }
  const base = normalizePosixPath(folder);
  if (!base) return null;
  return normalizePosixPath(base === '/' ? `/${name}` : `${base}/${name}`);
}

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
  if (ENCODED_SEPARATOR.test(path)) return null;

  const normalized = normalizePosixPath(path);
  return normalized === null ? null : `${FILE_SCHEME}${normalized === '/' ? '/' : normalized}`;
}

/** True only if `candidateUri` is a file strictly inside `folderUri`. */
export function isInsideFolder(folderUri: string, candidateUri: string): boolean {
  const folder = normalizeFileUri(folderUri);
  const candidate = normalizeFileUri(candidateUri);
  if (!folder || !candidate) return false;
  return isPathInside(folder.slice(FILE_SCHEME.length), candidate.slice(FILE_SCHEME.length));
}
