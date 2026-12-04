/**
 * Library service - Node.js FileSystemPort (Data & Platform adapter for the
 * server's music folders).
 *
 * Architecture role: the app's scanner (`AudioFileManager`, via
 * shared/domain.ts) never touches the disk itself; it asks a FileSystemPort.
 * This is the real-disk port used by `POST /api/v1/scans`, plus the
 * "open a scanned file for streaming" check used by `GET /tracks/:id/audio`.
 *
 * Security role (CWE-59, Improper Link Resolution Before File Access):
 *   - `lstat` never follows links, so the scanner sees a symlink AS a symlink
 *     and skips it. Its id is `${dev}:${ino}` so bind mounts / hard-linked
 *     folders are recognised as the same folder (loop guard).
 *   - Files are only ever opened with O_NOFOLLOW (the open fails with ELOOP if
 *     the final path component is a link) and O_NONBLOCK (a file swapped for a
 *     FIFO cannot hang the service).
 *   - After opening, the handle is `fstat`ed and its dev/ino must equal the
 *     earlier `lstat`: if the file was swapped (for another file or via a
 *     swapped parent folder) between the check and the open, the ids differ
 *     and the read is refused. Reads then go through the verified handle,
 *     never through the path again, so the bytes served are the bytes checked.
 *
 * POSIX only: O_NOFOLLOW does not exist on Windows (the services run on
 * Linux in Docker and on macOS/Linux in development).
 */
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, readdir, realpath, type FileHandle } from 'node:fs/promises';
import { isInsideAnyFolder, type FileKind, type FileStat, type FileSystemPort } from '../shared/domain';

/** Flags for every open of a user's music file: read only, never through a final symlink, never block on a FIFO. */
export const SAFE_OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** Error shaped like Node's fs errors, so callers can switch on `code`. */
function fsError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

/** Stable identity of an inode. BigInt stats avoid precision loss on file systems with 64-bit inode numbers. */
export function inodeId(stats: Pick<BigIntStats, 'dev' | 'ino'>): string {
  return `${stats.dev}:${stats.ino}`;
}

/** Maps lstat results to the scanner's FileKind (links are reported, not followed). */
function kindOf(stats: BigIntStats): FileKind {
  if (stats.isSymbolicLink()) return 'symlink';
  if (stats.isDirectory()) return 'directory';
  if (stats.isFile()) return 'file';
  return 'other'; // devices, sockets, FIFOs
}

/**
 * Opens a regular file for reading, guaranteeing the opened handle is the
 * exact inode `lstat` saw (and, when given, the inode recorded at scan time).
 * The caller owns the returned handle and must close it.
 *
 * @throws ELOOP when the path is (now) a symlink, ESTALE when the inode
 *         changed between check and open, EINVAL when it is not a regular file.
 */
export async function openVerified(path: string, expectedId?: string): Promise<{ handle: FileHandle; size: number; id: string }> {
  const before = await lstat(path, { bigint: true });
  if (before.isSymbolicLink()) throw fsError('ELOOP', 'Refusing to open a symbolic link');
  if (!before.isFile()) throw fsError('EINVAL', 'Not a regular file');
  const id = inodeId(before);
  if (expectedId !== undefined && id !== expectedId) throw fsError('ESTALE', 'File changed since it was scanned');

  // O_NOFOLLOW: if the path was swapped for a link after the lstat above, open fails with ELOOP.
  const handle = await open(path, SAFE_OPEN_FLAGS);
  try {
    const after = await handle.stat({ bigint: true });
    // Same dev/ino as the lstat: the handle is the file we checked, not a swapped-in one.
    if (inodeId(after) !== id || !after.isFile()) throw fsError('ESTALE', 'File changed while it was being opened');
    return { handle, size: Number(after.size), id };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Real-disk FileSystemPort for the AudioFileManager. Paths are absolute POSIX paths. */
export const nodeFileSystem: FileSystemPort = {
  async lstat(path: string): Promise<FileStat> {
    // lstat (not stat): a symlink is described as a symlink and never followed.
    const stats = await lstat(path, { bigint: true });
    return { kind: kindOf(stats), sizeBytes: Number(stats.size), id: inodeId(stats) };
  },

  async readdir(path: string): Promise<string[]> {
    return readdir(path);
  },

  async realpath(path: string): Promise<string> {
    return realpath(path);
  },

  async readHeader(path: string, byteCount: number): Promise<Uint8Array> {
    // The scanner passes the file's canonical real path. If any component is a
    // link by now (a parent folder swapped after the scan resolved it), the
    // real path differs and the read is refused before anything is opened.
    if ((await realpath(path)) !== path) throw fsError('ESTALE', 'Path changed while scanning');
    const { handle } = await openVerified(path);
    try {
      const buffer = Buffer.alloc(byteCount);
      const { bytesRead } = await handle.read(buffer, 0, byteCount, 0);
      return new Uint8Array(buffer.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  },
};

/**
 * Read-time check for streaming a scanned track: the stored path must still
 * be its own real path (no link anywhere on it), still inside an approved
 * root, and still the same inode the scan accepted. Returns an open, verified
 * handle; reads must use it (not the path).
 *
 * @throws an fs-style error (`code` set) describing why the file was refused
 */
export async function openScannedFile(path: string, expectedId: string, approvedRoots: readonly string[]) {
  const real = await realpath(path);
  if (real !== path) throw fsError('ELOOP', 'Path now resolves through a symbolic link');
  if (!isInsideAnyFolder(approvedRoots, real)) throw fsError('EACCES', 'Path is outside the approved music folders');
  return openVerified(path, expectedId);
}
