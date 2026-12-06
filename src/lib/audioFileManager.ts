/**
 * ScanDevice component: AudioFileManager finds audio files in a folder and
 * keeps the list of accepted files.
 *
 * Security role (CWE-59, Improper Link Resolution Before File Access): the
 * scanner is the part of the app that touches arbitrary user folders, so it
 *   - only scans inside approved root folders,
 *   - never follows symbolic links (file or folder) and logs every one it skips,
 *   - resolves each file's real path and re-checks it is inside an approved root,
 *   - remembers visited folders so link/mount loops cannot make it spin forever,
 *   - caps depth and file count so one scan stays bounded,
 *   - validates every file (type, size, name length, content signature) BEFORE
 *     it reaches the library, because the app later opens each file to read
 *     its metadata and a hostile file could crash a decoder.
 *
 * Reliability role (99% monthly SLO): one bad file or unreadable folder must
 * never crash a scan. Per-entry failures are recorded in the ScanReport and
 * the scan moves on. Only an unusable START folder throws (a ScanError).
 *
 * Design: pure TypeScript with no Node, Expo or React imports. All disk access
 * goes through the injected FileSystemPort, so the same scanner runs on the
 * Node backend (fs port), the web (folder-picker port) and in tests (an
 * in-memory fake), and it is testable without the UI.
 */

import { fileExtension, matchesExtension, SIGNATURE_BYTES } from './audioSignature';
import { ALLOWED_AUDIO_EXTENSIONS, DEFAULT_SCAN_LIMITS, type ScanLimits } from './scanConfig';
import {
  isAtOrInsideAnyFolder,
  isInsideAnyFolder,
  joinPosixPath,
  normalizePosixPath,
} from './safePath';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** What kind of entry a path is, WITHOUT following links (like POSIX lstat). */
export type FileKind = 'file' | 'directory' | 'symlink' | 'other';

/** Result of FileSystemPort.lstat. */
export type FileStat = {
  readonly kind: FileKind;
  /** Size in bytes (only meaningful for files). */
  readonly sizeBytes: number;
  /**
   * Stable identity of the entry, e.g. `${dev}:${ino}` on Node. Two paths
   * that reach the same folder (hard links, bind mounts) share an id, which
   * is how the scanner detects loops. Ports without inode numbers can use the
   * canonical real path.
   */
  readonly id: string;
};

/**
 * The only way the scanner touches storage. Paths are absolute POSIX paths.
 *
 * Errors: implementations throw for failures. An error whose `code` is
 * 'ENOENT' means "does not exist"; 'EACCES' or 'EPERM' means "permission
 * denied" (Node's fs codes; other ports should use the same codes).
 */
export interface FileSystemPort {
  /** Describes `path` itself; a symlink is reported as 'symlink', never followed. */
  lstat(path: string): Promise<FileStat>;
  /** Names (not paths) of the entries directly inside a directory. */
  readdir(path: string): Promise<string[]>;
  /** Canonical absolute path with every link and `..` resolved. */
  realpath(path: string): Promise<string>;
  /** Up to `byteCount` bytes from the start of a file (for the content signature check). */
  readHeader(path: string, byteCount: number): Promise<Uint8Array>;
}

/** Where scan messages go. Defaults to the console; tests inject a fake to assert logging. */
export type ScanLogger = {
  info(message: string, details?: unknown): void;
  warn(message: string, details?: unknown): void;
};

/** The simple scan data type: one accepted audio file. */
export type ScannedAudioFile = {
  /** Canonical real path of the file. */
  readonly path: string;
  /** File name only, e.g. "song.mp3". */
  readonly name: string;
  /** Lower-case extension without the dot, e.g. "mp3". */
  readonly extension: string;
  readonly sizeBytes: number;
};

/** A file offered to addAudioFile. `header` enables the content signature check. */
export type AudioFileCandidate = {
  readonly path: string;
  readonly sizeBytes: number;
  /** First bytes of the file. When omitted (e.g. a media-store row) the signature check is skipped. */
  readonly header?: Uint8Array;
};

/** Why a file or folder was not added. */
export type SkipReason =
  | 'INVALID_FILE'
  | 'INVALID_NAME'
  | 'UNSUPPORTED_TYPE'
  | 'NAME_TOO_LONG'
  | 'EMPTY_FILE'
  | 'TOO_LARGE'
  | 'OUTSIDE_APPROVED_FOLDER'
  | 'SIGNATURE_MISMATCH'
  | 'DUPLICATE'
  | 'SYMLINK'
  | 'NOT_REGULAR_FILE'
  | 'LOOP'
  | 'MAX_DEPTH'
  | 'MAX_FILES';

/** Result of addAudioFile: never throws, always says what happened. */
export type AddAudioFileResult =
  | { readonly ok: true; readonly file: ScannedAudioFile }
  | { readonly ok: false; readonly reason: SkipReason };

/** Everything one findAudioFiles() call did. Also logged as a one-line summary. */
export type ScanReport = {
  /** Files accepted by THIS scan. */
  readonly audioFiles: readonly ScannedAudioFile[];
  /** Entries deliberately not added, with the reason (links, wrong type, limits...). */
  readonly skipped: readonly { readonly path: string; readonly reason: SkipReason }[];
  /** Entries that failed unexpectedly (unreadable file, I/O error). The scan carried on. */
  readonly errors: readonly { readonly path: string; readonly message: string }[];
  /** Number of folders actually read. */
  readonly foldersVisited: number;
};

/** Why a scan could not start. */
export type ScanErrorCode = 'INVALID_PATH' | 'NOT_FOUND' | 'RESTRICTED';

/** Thrown by findAudioFiles only when the START folder is unusable. */
export class ScanError extends Error {
  readonly code: ScanErrorCode;

  constructor(code: ScanErrorCode, message: string) {
    super(message);
    this.name = 'ScanError';
    this.code = code;
    // Keeps `instanceof ScanError` working when classes are down-compiled.
    Object.setPrototypeOf(this, ScanError.prototype);
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Last segment of a POSIX path. */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Node-style error code ('ENOENT', 'EACCES', ...) if the error has one. */
function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const PERMISSION_CODES: ReadonlySet<string> = new Set(['EACCES', 'EPERM']);

const consoleLogger: ScanLogger = {
  info: (message, details) => console.log(message, details ?? ''),
  warn: (message, details) => console.warn(message, details ?? ''),
};

/** Mutable report used while a scan runs; exposed read-only when it finishes. */
type ScanState = {
  audioFiles: ScannedAudioFile[];
  skipped: { path: string; reason: SkipReason }[];
  errors: { path: string; message: string }[];
  foldersVisited: number;
  /** Stable ids of folders already read: the loop and duplicate guard. */
  visited: Set<string>;
  /** Folders still to read, breadth first (no recursion, so no stack overflow). */
  queue: { path: string; depth: number }[];
  limitReached: boolean;
};

// ---------------------------------------------------------------------------
// AudioFileManager
// ---------------------------------------------------------------------------

/** Finds, validates and stores audio files from approved folders. */
export class AudioFileManager {
  private readonly accepted: ScannedAudioFile[] = [];
  private readonly acceptedPaths = new Set<string>();
  private readonly approvedRoots: readonly string[];

  /**
   * @param fs            storage access for this platform
   * @param approvedRoots absolute, canonical (already real-path) folders the
   *                      scanner may read; nothing outside them is ever added
   * @param limits        defaults to DEFAULT_SCAN_LIMITS; tests pass smaller ones
   * @param logger        defaults to the console
   */
  constructor(
    private readonly fs: FileSystemPort,
    approvedRoots: readonly string[],
    private readonly limits: ScanLimits = DEFAULT_SCAN_LIMITS,
    private readonly logger: ScanLogger = consoleLogger,
  ) {
    // Invalid roots and "/" are dropped: approving the whole disk defeats the point.
    this.approvedRoots = approvedRoots
      .map(normalizePosixPath)
      .filter((root): root is string => root !== null && root !== '/');
  }

  /** True if the name ends in a supported audio extension (lookup Set, no if/else chain). */
  static isAudioFile(name: string): boolean {
    return typeof name === 'string' && ALLOWED_AUDIO_EXTENSIONS.has(fileExtension(name));
  }

  /** Read-only snapshot of every accepted file, across all scans. */
  get audioFiles(): readonly ScannedAudioFile[] {
    return Object.freeze([...this.accepted]);
  }

  /**
   * Validates a file and adds it to the library. Checks run cheapest first and
   * stop at the first failure ("validate early"), so a bad file is rejected
   * before anything expensive or risky happens. Never throws.
   */
  addAudioFile(file: AudioFileCandidate): AddAudioFileResult {
    const reason = this.rejectionReason(file);
    if (reason) return { ok: false, reason };

    const path = normalizePosixPath(file.path) as string; // validated above
    const name = baseName(path);
    const accepted: ScannedAudioFile = Object.freeze({
      path,
      name,
      extension: fileExtension(name),
      sizeBytes: file.sizeBytes,
    });
    this.accepted.push(accepted);
    this.acceptedPaths.add(path);
    return { ok: true, file: accepted };
  }

  /**
   * Walks `directory` and everything below it (within the limits) and adds
   * every valid audio file found.
   *
   * @throws ScanError INVALID_PATH for null/empty/malformed paths, a start that
   *         is a link or not a folder; NOT_FOUND if it does not exist;
   *         RESTRICTED if it is outside the approved roots or permission is denied.
   */
  async findAudioFiles(directory: string | null | undefined): Promise<ScanReport> {
    const start = await this.checkStartFolder(directory);
    const state: ScanState = {
      audioFiles: [],
      skipped: [],
      errors: [],
      foldersVisited: 0,
      visited: new Set(),
      queue: [{ path: start, depth: 0 }],
      limitReached: false,
    };

    while (state.queue.length > 0 && !state.limitReached) {
      const folder = state.queue.shift()!;
      await this.scanFolder(folder.path, folder.depth, state);
    }

    const report: ScanReport = {
      audioFiles: state.audioFiles,
      skipped: state.skipped,
      errors: state.errors,
      foldersVisited: state.foldersVisited,
    };
    this.logger.info('[scan] finished', {
      directory: start,
      found: report.audioFiles.length,
      skipped: report.skipped.length,
      errors: report.errors.length,
      foldersVisited: report.foldersVisited,
    });
    return report;
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  /** The single "is this file allowed?" decision. Returns null when allowed. */
  private rejectionReason(file: AudioFileCandidate): SkipReason | null {
    if (!file || typeof file.path !== 'string' || !Number.isFinite(file.sizeBytes)) {
      return 'INVALID_FILE';
    }
    const path = normalizePosixPath(file.path);
    if (!path) return 'INVALID_FILE';

    const name = baseName(path);
    if (name.length > this.limits.maxFileNameLength) return 'NAME_TOO_LONG';
    if (!AudioFileManager.isAudioFile(name)) return 'UNSUPPORTED_TYPE';
    if (file.sizeBytes <= 0) return 'EMPTY_FILE';
    if (file.sizeBytes > this.limits.maxFileSizeBytes) return 'TOO_LARGE';
    if (!isInsideAnyFolder(this.approvedRoots, path)) return 'OUTSIDE_APPROVED_FOLDER';
    if (file.header && !matchesExtension(name, file.header)) return 'SIGNATURE_MISMATCH';
    if (this.acceptedPaths.has(path)) return 'DUPLICATE';
    return null;
  }

  /** Validates the folder a scan starts from; every failure is a typed ScanError. */
  private async checkStartFolder(directory: string | null | undefined): Promise<string> {
    if (typeof directory !== 'string' || directory.trim() === '') {
      throw new ScanError('INVALID_PATH', 'A folder path is required.');
    }
    const start = normalizePosixPath(directory);
    if (!start) throw new ScanError('INVALID_PATH', `Not a valid absolute path: ${directory}`);
    if (!isAtOrInsideAnyFolder(this.approvedRoots, start)) {
      this.logger.warn('[security] Blocked scan outside approved folders', { path: start });
      throw new ScanError('RESTRICTED', `Folder is not in an approved location: ${start}`);
    }

    const stat = await this.startStat(start);
    // Even the start folder must not be a link: following it could leave the approved roots.
    if (stat.kind === 'symlink') {
      this.logger.warn('[security] Blocked scan of a symbolic link', { path: start });
      throw new ScanError('RESTRICTED', `Folder is a symbolic link: ${start}`);
    }
    if (stat.kind !== 'directory') throw new ScanError('INVALID_PATH', `Not a folder: ${start}`);
    return start;
  }

  /** lstat for the start folder, translating port errors into ScanError codes. */
  private async startStat(start: string): Promise<FileStat> {
    try {
      return await this.fs.lstat(start);
    } catch (error) {
      const code = errorCode(error);
      if (code && PERMISSION_CODES.has(code)) {
        throw new ScanError('RESTRICTED', `Permission denied: ${start}`);
      }
      throw new ScanError('NOT_FOUND', `Folder not found: ${start}`);
    }
  }

  // -------------------------------------------------------------------------
  // Walking
  // -------------------------------------------------------------------------

  /** Reads one folder and handles each entry. Never throws. */
  private async scanFolder(path: string, depth: number, state: ScanState): Promise<void> {
    const names = await this.readFolderOnce(path, state);
    if (!names) return;

    for (const name of names) {
      if (state.limitReached) return;
      await this.scanEntry(path, name, depth, state);
    }
  }

  /**
   * Marks the folder visited and lists it. Returns null when it was already
   * visited (a loop or a second route to the same folder) or cannot be read.
   */
  private async readFolderOnce(path: string, state: ScanState): Promise<string[] | null> {
    try {
      const { id } = await this.fs.lstat(path);
      if (state.visited.has(id)) {
        this.skip(state, path, 'LOOP');
        return null;
      }
      state.visited.add(id);
      state.foldersVisited++;
      return await this.fs.readdir(path);
    } catch (error) {
      this.recordError(state, path, error);
      return null;
    }
  }

  /** Classifies one directory entry. Per-entry errors are recorded, never thrown. */
  private async scanEntry(folder: string, name: string, depth: number, state: ScanState) {
    const path = joinPosixPath(folder, name);
    if (!path) {
      this.skip(state, `${folder}/${name}`, 'INVALID_NAME');
      return;
    }
    try {
      const stat = await this.fs.lstat(path);
      await this.handleEntry(path, stat, depth, state);
    } catch (error) {
      this.recordError(state, path, error);
    }
  }

  private async handleEntry(path: string, stat: FileStat, depth: number, state: ScanState) {
    switch (stat.kind) {
      case 'symlink':
        // Never follow links: a link can point anywhere, including outside the
        // approved roots or back up the tree (a loop). Skip and log it.
        this.logger.warn('[security] Skipped symbolic link', { path });
        this.skip(state, path, 'SYMLINK');
        return;
      case 'directory':
        this.queueFolder(path, depth + 1, state);
        return;
      case 'file':
        await this.handleFile(path, stat, state);
        return;
      default:
        // Devices, sockets, pipes: reading a pipe can block forever.
        this.skip(state, path, 'NOT_REGULAR_FILE');
    }
  }

  private queueFolder(path: string, depth: number, state: ScanState) {
    if (depth > this.limits.maxDepth) {
      this.skip(state, path, 'MAX_DEPTH');
      return;
    }
    state.queue.push({ path, depth });
  }

  /** Validates and adds one regular file, cheapest checks first. */
  private async handleFile(path: string, stat: FileStat, state: ScanState) {
    // Cheap name/size checks first, so we never open a file we would reject anyway.
    const early = this.rejectionReason({ path, sizeBytes: stat.sizeBytes });
    if (early) {
      this.skip(state, path, early);
      return;
    }
    if (state.audioFiles.length >= this.limits.maxFilesPerScan) {
      state.limitReached = true;
      this.skip(state, path, 'MAX_FILES');
      this.logger.warn('[scan] File limit reached; scan stopped early', {
        limit: this.limits.maxFilesPerScan,
      });
      return;
    }

    // Resolve the REAL path and re-check containment: lstat said "file", but
    // the path could still reach outside through a parent folder swapped for a
    // link after the walk (time-of-check / time-of-use). Hard links can't be
    // detected this way (their real path is their own); the signature check
    // below is their backstop, since a hard-linked non-audio file is rejected.
    const realPath = await this.fs.realpath(path);
    if (!isInsideAnyFolder(this.approvedRoots, realPath)) {
      this.logger.warn('[security] Blocked file resolving outside approved folders', {
        path,
        realPath,
      });
      this.skip(state, path, 'OUTSIDE_APPROVED_FOLDER');
      return;
    }

    const header = await this.fs.readHeader(realPath, SIGNATURE_BYTES);
    const result = this.addAudioFile({ path: realPath, sizeBytes: stat.sizeBytes, header });
    if (result.ok) state.audioFiles.push(result.file);
    else this.skip(state, path, result.reason);
  }

  // -------------------------------------------------------------------------
  // Reporting
  // -------------------------------------------------------------------------

  private skip(state: ScanState, path: string, reason: SkipReason) {
    state.skipped.push({ path, reason });
  }

  private recordError(state: ScanState, path: string, error: unknown) {
    const message = errorMessage(error);
    // Unreadable files and folders are logged so crash/log review (phase 6) can spot patterns.
    this.logger.warn('[scan] Could not read entry; skipped', { path, message });
    state.errors.push({ path, message });
  }
}
