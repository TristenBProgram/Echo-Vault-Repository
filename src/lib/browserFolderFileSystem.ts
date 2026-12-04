/**
 * BROWSER FOLDER FILE SYSTEM (Domain layer helper for the web scanner).
 *
 * A browser cannot read the computer's disk, but when the person picks a
 * folder (`<input type="file" webkitdirectory>`) it hands the page one `File`
 * object per file inside it, each with a `webkitRelativePath` such as
 * "Music/Albums/song.mp3". This module turns that flat list into a virtual,
 * read-only folder tree that implements the scanner's `FileSystemPort`, so the
 * SAME AudioFileManager that guards the server and the tests also guards the
 * web "Scan a folder" feature.
 *
 * Security role (CWE-59 / CWE-22):
 * - The tree only contains what the person picked. There is no way to name a
 *   path outside it: every lookup outside the tree is ENOENT.
 * - Browsers never expose symbolic links through a folder picker (they give
 *   file contents, not links), so `lstat` never reports 'symlink' and
 *   `realpath` is the identity for paths in the tree.
 * - `webkitRelativePath` is still treated as untrusted input: an entry whose
 *   path has `..`, `.`, empty segments, backslashes or NUL bytes is kept out
 *   of the tree entirely and listed in `rejected`, so a crafted name can never
 *   become a path that climbs out of the picked folder.
 *
 * Plain TypeScript with no DOM, Expo or React imports (only File-like objects),
 * so Jest tests it with fake files.
 */

import type { FileStat, FileSystemPort } from './audioFileManager';
import { normalizePosixPath } from './safePath';

/** The parts of a browser `File` this module uses (so tests can pass fakes). */
export type FileLike = {
  readonly name: string;
  readonly size: number;
  /** "Picked/sub/song.mp3" for folder picks; "" for plain file picks. */
  readonly webkitRelativePath?: string;
  readonly lastModified?: number;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
};

/** The virtual tree built from one folder pick. */
export type BrowserFolderTree<F extends FileLike = FileLike> = {
  /** FileSystemPort over the picked files; pass it to AudioFileManager. */
  readonly fs: FileSystemPort;
  /**
   * The picked folder's virtual path. Use it as BOTH the only approved root
   * and the scan's start folder.
   */
  readonly folder: string;
  /** The original File for a path in the tree (to save its audio), or undefined. */
  fileAt(path: string): F | undefined;
  /** Relative paths of picked files that were kept out of the tree as unsafe. */
  readonly rejected: readonly string[];
  /** How many picked files made it into the tree. */
  readonly fileCount: number;
};

/** Every picked file lives under this virtual root; it is never a real disk path. */
export const BROWSER_FOLDER_ROOT = '/picked';

/** A port error with a Node-style code, which AudioFileManager understands. */
function notFound(path: string): Error {
  return Object.assign(new Error(`Not found: ${path}`), { code: 'ENOENT' });
}

/**
 * Splits an untrusted relative path into plain segments, or returns null if
 * any segment could change which folder the path points into.
 */
function safeSegments(relativePath: string): string[] | null {
  if (relativePath.includes('\0') || relativePath.includes('\\')) return null;
  const segments = relativePath.split('/');
  // Each segment must be a real name: "", "." and ".." would let the path
  // collapse or climb when it is normalised (CWE-22 traversal).
  if (segments.some(s => s === '' || s === '.' || s === '..')) return null;
  return segments;
}

/**
 * True when this browser can open a folder picker (`webkitdirectory`, which
 * every current desktop browser supports). Safe to call outside a browser.
 */
export function supportsFolderPicking(): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
  return 'webkitdirectory' in document.createElement('input');
}

/**
 * Builds the virtual tree for one folder pick.
 *
 * Files are placed at `/picked/<webkitRelativePath>` (or `/picked/<name>` for
 * a plain multi-file pick). If every file shares one top folder (the normal
 * case for a folder pick), that folder is the scan folder; otherwise
 * `/picked` itself is.
 */
export function createBrowserFolderFileSystem<F extends FileLike>(files: readonly F[]): BrowserFolderTree<F> {
  const filesByPath = new Map<string, F>();
  /** folder path -> names directly inside it */
  const folders = new Map<string, Set<string>>([[BROWSER_FOLDER_ROOT, new Set()]]);
  const rejected: string[] = [];
  const topFolders = new Set<string>();

  for (const file of files) {
    const relative = file.webkitRelativePath || file.name;
    const segments = typeof relative === 'string' ? safeSegments(relative) : null;
    const path = segments && normalizePosixPath(`${BROWSER_FOLDER_ROOT}/${segments.join('/')}`);
    // Belt and braces: after normalising, the path must still be exactly the
    // segments we validated, under the virtual root.
    if (!segments || !path || path !== `${BROWSER_FOLDER_ROOT}/${segments.join('/')}`) {
      rejected.push(String(relative));
      continue;
    }
    if (filesByPath.has(path) || folders.has(path)) continue; // first entry wins

    // Register every parent folder on the way down.
    let parent = BROWSER_FOLDER_ROOT;
    let clash = false;
    for (const segment of segments.slice(0, -1)) {
      const folder = `${parent}/${segment}`;
      if (filesByPath.has(folder)) {
        clash = true; // a file and a folder with the same path: keep the file
        break;
      }
      folders.get(parent)!.add(segment);
      if (!folders.has(folder)) folders.set(folder, new Set());
      parent = folder;
    }
    if (clash) {
      rejected.push(relative);
      continue;
    }
    folders.get(parent)!.add(segments[segments.length - 1]);
    filesByPath.set(path, file);
    topFolders.add(segments.length > 1 ? segments[0] : '');
  }

  // One shared top folder (and no loose files) = the folder the person picked.
  const [onlyTop] = topFolders;
  const folder = topFolders.size === 1 && onlyTop ? `${BROWSER_FOLDER_ROOT}/${onlyTop}` : BROWSER_FOLDER_ROOT;

  const fs: FileSystemPort = {
    async lstat(path: string): Promise<FileStat> {
      const key = normalizePosixPath(path);
      if (key && folders.has(key)) return { kind: 'directory', sizeBytes: 0, id: key };
      const file = key ? filesByPath.get(key) : undefined;
      if (file) return { kind: 'file', sizeBytes: file.size, id: key! };
      throw notFound(path);
    },
    async readdir(path: string): Promise<string[]> {
      const key = normalizePosixPath(path);
      const names = key ? folders.get(key) : undefined;
      if (!names) throw notFound(path);
      return [...names].sort();
    },
    async realpath(path: string): Promise<string> {
      // No links can exist in a picked folder, so the real path is the
      // normalised path, provided it is actually in the tree.
      const key = normalizePosixPath(path);
      if (key && (folders.has(key) || filesByPath.has(key))) return key;
      throw notFound(path);
    },
    async readHeader(path: string, byteCount: number): Promise<Uint8Array> {
      const key = normalizePosixPath(path);
      const file = key ? filesByPath.get(key) : undefined;
      if (!file) throw notFound(path);
      // Only the first bytes are read; the rest of the file is never loaded here.
      return new Uint8Array(await file.slice(0, Math.max(0, byteCount)).arrayBuffer());
    },
  };

  return {
    fs,
    folder,
    fileAt: path => {
      const key = normalizePosixPath(path);
      return key ? filesByPath.get(key) : undefined;
    },
    rejected,
    fileCount: filesByPath.size,
  };
}
