/**
 * Library service - Scan Device logic (service layer).
 *
 * Architecture role: business rules for `POST /api/v1/scans` and
 * `GET /api/v1/scans/latest`. It runs the app's own scanner
 * (`AudioFileManager`, from shared/domain.ts) over the approved music folders
 * through the real-disk FileSystemPort, turns accepted files into library
 * tracks, persists the report, and publishes `scan.completed`.
 *
 * Security role (CWE-59):
 *   - Only folders in MUSIC_DIRS (canonicalised at startup) can be scanned.
 *     A requested folder must be inside one AND must be its own real path, so
 *     a link anywhere on the requested path is refused (403), not followed.
 *   - The scanner itself skips every symlink, loop and out-of-root file.
 *   - Absolute paths stay on the server: tracks get an id hashed from the real
 *     path and a `uri` pointing at the streaming endpoint; reports use paths
 *     relative to their music folder and error codes instead of OS messages
 *     (which embed absolute paths).
 *
 * Reliability role: one unreadable entry never fails a scan (the scanner
 * records it and moves on); scans are serialised so two clients cannot run
 * overlapping walks of the same disk.
 */
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import {
  AudioFileManager,
  DEFAULT_SCAN_LIMITS,
  isInsideAnyFolder,
  normalizePosixPath,
  parseFilename,
  ScanError,
  type FileSystemPort,
  type ScanErrorCode,
  type ScanLimits,
  type ScanReport,
  type Track,
} from '../shared/domain';
import { HttpError, notFound } from '../shared/errors';
import type { Publisher } from '../shared/events';
import type { Logger } from '../shared/logger';
import { nodeFileSystem } from './nodeFileSystem';
import { audioUri } from './service';
import type { LibraryStore, ScanEntry, ScanReportBody } from './store';

/** Most skipped entries kept in one report, so a huge folder can't bloat responses or library.json. */
export const MAX_REPORTED_ENTRIES = 1000;

/** Content type served for each accepted extension (the scanner only accepts these). */
const CONTENT_TYPES = new Map<string, string>([
  ['mp3', 'audio/mpeg'],
  ['wav', 'audio/wav'],
  ['flac', 'audio/flac'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['ogg', 'audio/ogg'],
]);

/** HTTP status for each typed scanner error. */
const STATUS_FOR: Record<ScanErrorCode, number> = { INVALID_PATH: 400, NOT_FOUND: 404, RESTRICTED: 403 };

/** Server-generated, stable track id for a scanned file: a hash of its real path (never the path itself). */
export function scannedTrackId(realPath: string): string {
  return `scan-${createHash('sha256').update(realPath, 'utf8').digest('hex').slice(0, 40)}`;
}

/** Turns a scanner error into the API's error shape (400 / 404 / 403). */
function toHttpError(error: ScanError): HttpError {
  // The scanner's message can contain the absolute path; clients get a generic one.
  const messages: Record<ScanErrorCode, string> = {
    INVALID_PATH: 'directory must be an absolute path to a folder',
    NOT_FOUND: 'Folder not found',
    RESTRICTED: 'Folder is not inside an approved music folder',
  };
  return new HttpError(STATUS_FOR[error.code], error.code.toLowerCase(), messages[error.code]);
}

/** "EACCES: permission denied, open '/music/x'" -> "EACCES" (no path leaks to clients). */
function errorCodeOf(message: string): string {
  return /^([A-Z][A-Z0-9_]+)\b/.exec(message)?.[1] ?? 'READ_ERROR';
}

/** Options for ScanService (tests inject smaller limits). */
export type ScanServiceOptions = {
  limits?: ScanLimits;
  fs?: FileSystemPort;
};

/** Scans the approved music folders into the library. */
export class ScanService {
  private running = false;
  private readonly limits: ScanLimits;
  private readonly fs: FileSystemPort;

  constructor(
    private readonly store: LibraryStore,
    private readonly publish: Publisher,
    /** Canonical approved folders (see musicRoots.ts). Empty = scanning disabled. */
    private readonly roots: readonly string[],
    private readonly logger: Logger,
    options: ScanServiceOptions = {},
  ) {
    this.limits = options.limits ?? DEFAULT_SCAN_LIMITS;
    this.fs = options.fs ?? nodeFileSystem;
  }

  /** The last persisted report, or 404 before the first scan. */
  latest(): ScanReportBody {
    if (!this.store.lastScan) throw notFound('No scan has run yet', 'no_scan');
    return this.store.lastScan;
  }

  /**
   * Scans `directory` (an absolute folder inside an approved root) or, when
   * it is undefined, every approved root. Upserts each accepted file as a
   * `source: 'device'` track and returns the report.
   *
   * @throws 503 scanning_disabled, 409 scan_in_progress, 400/404/403 from ScanError
   */
  async scan(directory: string | undefined): Promise<ScanReportBody> {
    if (this.roots.length === 0) {
      throw new HttpError(503, 'scanning_disabled', 'Scanning is disabled: the server has no music folders (set MUSIC_DIRS).');
    }
    if (this.running) throw new HttpError(409, 'scan_in_progress', 'A scan is already running; try again when it finishes.');
    this.running = true;
    try {
      return await this.run(directory);
    } finally {
      this.running = false;
    }
  }

  private async run(directory: string | undefined): Promise<ScanReportBody> {
    const started = Date.now();
    // One manager per request: it de-duplicates files across overlapping roots.
    const manager = new AudioFileManager(this.fs, this.roots, this.limits, {
      info: (message, details) => this.logger.info(message, { details }),
      warn: (message, details) => this.logger.warn(message, { details }),
    });

    const reports: ScanReport[] = [];
    const rootErrors: { path: string; code: string }[] = [];
    if (directory === undefined) {
      // Default: every approved root. A root that vanished since startup is
      // reported as an error entry instead of failing the other roots.
      for (const root of this.roots) {
        try {
          reports.push(await manager.findAudioFiles(root));
        } catch (error) {
          if (!(error instanceof ScanError)) throw error;
          rootErrors.push({ path: '.', code: error.code });
        }
      }
    } else {
      await this.refuseLinkedStart(directory);
      try {
        reports.push(await manager.findAudioFiles(directory));
      } catch (error) {
        if (error instanceof ScanError) throw toHttpError(error);
        throw error;
      }
    }

    const added = await this.upsertTracks(reports);
    const skipped: ScanEntry[] = reports.flatMap(r => r.skipped.map(s => ({ path: this.relative(s.path), reason: s.reason })));
    const errors = [
      ...rootErrors,
      ...reports.flatMap(r => r.errors.map(e => ({ path: this.relative(e.path), code: errorCodeOf(e.message) }))),
    ];
    const body: ScanReportBody = {
      found: reports.reduce((n, r) => n + r.audioFiles.length, 0),
      added,
      skipped: skipped.slice(0, MAX_REPORTED_ENTRIES),
      errors: errors.slice(0, MAX_REPORTED_ENTRIES),
      foldersVisited: reports.reduce((n, r) => n + r.foldersVisited, 0),
      durationMs: Date.now() - started,
      finishedAt: Date.now(),
    };
    if (skipped.length > MAX_REPORTED_ENTRIES) body.skippedTotal = skipped.length;

    this.store.lastScan = body;
    await this.store.save();
    this.logger.info('scan.finished', {
      found: body.found,
      added: body.added,
      skipped: skipped.length,
      errors: errors.length,
      foldersVisited: body.foldersVisited,
      durationMs: body.durationMs,
    });
    for (const entry of skipped) {
      if (entry.reason === 'SYMLINK' || entry.reason === 'LOOP' || entry.reason === 'OUTSIDE_APPROVED_FOLDER') {
        this.logger.warn('[security] scan.blocked', entry);
      }
    }
    this.publish('scan.completed', { found: body.found, added: body.added, skipped: skipped.length, errors: errors.length });
    return body;
  }

  /**
   * A requested start folder must be its own real path. The scanner already
   * refuses a start folder that IS a link; this also catches a link on any
   * PARENT component (`/music/link-to-etc/sub`), which lstat would follow.
   */
  private async refuseLinkedStart(directory: string): Promise<void> {
    const normalized = normalizePosixPath(directory);
    if (!normalized) return; // the scanner rejects it as INVALID_PATH
    const approved = this.roots.includes(normalized) || isInsideAnyFolder(this.roots, normalized);
    if (!approved) return; // the scanner rejects it as RESTRICTED (and logs it)
    let real: string;
    try {
      real = await realpath(normalized);
    } catch {
      return; // missing: the scanner reports NOT_FOUND
    }
    if (real !== normalized) {
      this.logger.warn('[security] Blocked scan through a symbolic link', { path: normalized });
      throw toHttpError(new ScanError('RESTRICTED', 'Folder path goes through a symbolic link'));
    }
  }

  /** Upserts accepted files as device tracks; returns how many were new. */
  private async upsertTracks(reports: readonly ScanReport[]): Promise<number> {
    let added = 0;
    for (const file of reports.flatMap(r => r.audioFiles)) {
      // Record the inode the scan accepted; streaming refuses any other inode at this path.
      let fileId: string;
      try {
        const stat = await this.fs.lstat(file.path);
        if (stat.kind !== 'file') continue; // swapped since the scan read it: never record it
        fileId = stat.id;
      } catch {
        continue; // vanished since the scan read it
      }
      const id = scannedTrackId(file.path);
      const existing = this.store.getTrack(id);
      const parsed = parseFilename(file.name);
      const track: Track = {
        id,
        uri: audioUri(id),
        fileName: file.name,
        // A rescan keeps what the library already learned (edited names, real duration).
        title: existing?.title ?? parsed.title,
        artist: existing?.artist ?? parsed.artist,
        duration: existing?.duration ?? 0,
        addedAt: existing?.addedAt ?? Date.now(),
        source: 'device',
      };
      if (!existing) added++;
      this.store.setTrack(track);
      this.store.setScanned({
        trackId: id,
        path: file.path,
        fileId,
        contentType: CONTENT_TYPES.get(file.extension) ?? 'application/octet-stream',
      });
    }
    return added;
  }

  /** Path relative to the approved root that contains it ("." for the root itself). */
  private relative(path: string): string {
    for (const root of this.roots) {
      if (path === root) return '.';
      if (path.startsWith(`${root}/`)) return path.slice(root.length + 1);
    }
    // Never return an absolute path; the last segment is enough to find the entry.
    return path.slice(path.lastIndexOf('/') + 1);
  }
}
