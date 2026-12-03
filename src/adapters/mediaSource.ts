/**
 * MEDIA SOURCE (Data & Platform adapter layer).
 *
 * The one place the State layer goes to find music on the device: scanning
 * the phone's media store, importing picked files, and deleting imported
 * copies. It wraps `lib/scanner`; importing `../lib/scanner` (not the file
 * directly) lets Metro swap in `scanner.web.ts` in the browser.
 */
import { Platform } from 'react-native';
import {
  deleteImportedFile as deleteFile,
  importFromFiles as importFiles,
  scanDevice as scan,
  type ScanResult,
} from '../lib/scanner';
import type { Track } from '../types';

export type { ScanResult };

/** True where the app can scan the device for audio (Android only; iPhone and web pick files). */
export function canScan(): boolean {
  return Platform.OS === 'android';
}

/** Finds every audio file the device knows about. Never throws; failures come back as `{ ok: false }`. */
export function scanDevice(): Promise<ScanResult> {
  return scan();
}

/** Lets the person pick audio files and copies them into app storage. Resolves to the new tracks ([] if cancelled). */
export function importFromFiles(): Promise<Track[]> {
  return importFiles();
}

/** Deletes an imported song's stored audio. Does nothing for scanned device songs. */
export function deleteImportedFile(track: Track): void {
  deleteFile(track);
}
