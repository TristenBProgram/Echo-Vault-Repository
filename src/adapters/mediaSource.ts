/**
 * MEDIA SOURCE (Data & Platform adapter layer).
 *
 * The one place the State layer goes to find music on the device: scanning
 * (Android's media store, or a folder picked in the browser), importing
 * picked files, and deleting imported copies. It wraps `lib/scanner`;
 * importing `../lib/scanner` (not the file directly) lets Metro swap in
 * `scanner.web.ts` in the browser.
 *
 * It also connects the domain scanner's messages to the app logger: every
 * link or path the scanner blocks becomes a `scan.blocked` warning.
 */
import { Platform } from 'react-native';
import type { ScanLogger } from '../lib/audioFileManager';
import { supportsFolderPicking } from '../lib/browserFolderFileSystem';
import {
  deleteImportedFile as deleteFile,
  importFromFiles as importFiles,
  scanDevice as scan,
  type ScanResult,
  type ScanSummary,
} from '../lib/scanner';
import type { Track } from '../types';
import { logger } from './logger';

export type { ScanResult, ScanSummary };

/**
 * True where the app can scan: Android (media store) and browsers that can
 * pick a whole folder (web "Scan a folder"). iPhone only picks files.
 */
export function canScan(): boolean {
  if (Platform.OS === 'android') return true;
  return Platform.OS === 'web' && supportsFolderPicking();
}

/**
 * Routes AudioFileManager messages to the app logger.
 * - "[security] ..." warnings (a skipped symbolic link, a path resolving
 *   outside the approved folder, an unsafe name) -> one `scan.blocked` warning
 *   each, so blocked CWE-59 attempts are visible in logs and crash tooling.
 * - other warnings (an unreadable file, the file limit) -> `scan.warning`.
 * - the walker's own "[scan] finished" line is dropped: the LibraryStore logs
 *   the single `scan.finished` summary for the whole scan.
 */
export const scanLogger: ScanLogger = {
  info: () => {},
  warn(message, details) {
    const data = { message, ...(details && typeof details === 'object' ? details as Record<string, unknown> : {}) };
    if (message.startsWith('[security]')) logger.warn('scan.blocked', data);
    else logger.warn('scan.warning', data);
  },
};

/** Scans for audio files (Android media store, or a picked folder on web). Never throws; failures come back as `{ ok: false }`. */
export function scanDevice(): Promise<ScanResult> {
  return scan(scanLogger);
}

/** Lets the person pick audio files and copies them into app storage. Resolves to the new tracks ([] if cancelled). */
export function importFromFiles(): Promise<Track[]> {
  return importFiles();
}

/** Deletes an imported song's stored audio. Does nothing for scanned device songs. */
export function deleteImportedFile(track: Track): void {
  deleteFile(track);
}
