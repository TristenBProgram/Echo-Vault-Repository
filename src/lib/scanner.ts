/**
 * DEVICE SCANNER (Domain layer, native version; Metro loads scanner.web.ts in
 * browsers). Wrapped by adapters/mediaSource.ts, which is the only caller.
 *
 * - Android: reads the phone's media store and runs every row through the
 *   Scan Device AudioFileManager before it becomes a track.
 * - iOS: apps cannot browse the phone's files, so scanning is 'unsupported'
 *   and people import songs with the document picker instead.
 * - Imported copies live only in the app's own music folder; copying and
 *   deleting re-check that with safePath (CWE-59).
 */
import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import {
  AssetField,
  MediaType,
  Query,
  requestPermissionsAsync,
} from 'expo-media-library';
import type { Track } from '../types';
import { AudioFileManager, type FileSystemPort, type ScanLogger } from './audioFileManager';
import { parseFilename } from './format';
import { DEFAULT_SCAN_LIMITS } from './scanConfig';
import { isInsideFolder, joinPosixPath } from './safePath';
import { rowsToTracks, type MediaRow } from './tracks';

/**
 * Counts from one scan, shown to the person and logged.
 * - found:   files the scan looked at (media-store rows, or files in the picked folder)
 * - added:   files accepted and returned as tracks
 * - skipped: files deliberately left out (wrong type, too short, unsafe path, disguised...)
 * - errors:  files that could not be read or saved (the scan carried on)
 */
export type ScanSummary = { found: number; added: number; skipped: number; errors: number };

/**
 * Outcome of scanDevice(). Never thrown: failures come back as `ok: false`.
 * 'cancelled' means the person closed the folder picker; it is not an error.
 */
export type ScanResult =
  | { ok: true; tracks: Track[]; report?: ScanSummary }
  | { ok: false; reason: 'unsupported' | 'permission' | 'error' | 'cancelled'; message?: string };

/** Same as DEFAULT_SCAN_LIMITS.maxFilesPerScan: the media query never returns more rows. */
export const MEDIA_QUERY_LIMIT = DEFAULT_SCAN_LIMITS.maxFilesPerScan;

/**
 * Virtual approved root for media-store rows. Rows are not real paths, so each
 * row is validated as `/media-store/<encoded id>/<filename>`; the encoded id
 * keeps two songs with the same name in different folders distinct.
 */
const MEDIA_STORE_ROOT = '/media-store';

/**
 * expo-media-library 58 metadata (AssetMetadata) has no file size, so the
 * size limit cannot be checked for media-store rows. They are passed as a
 * non-empty file of unknown size; that is safe here because the player
 * streams the content:// URI and the app never loads the whole file itself.
 */
const UNKNOWN_SIZE_BYTES = 1;

/** Media-store rows never touch the disk through the scanner, so any port call is a bug. */
const NO_DISK_ACCESS: FileSystemPort = {
  lstat: () => Promise.reject(new Error('Media-store validation does not read the disk')),
  readdir: () => Promise.reject(new Error('Media-store validation does not read the disk')),
  realpath: () => Promise.reject(new Error('Media-store validation does not read the disk')),
  readHeader: () => Promise.reject(new Error('Media-store validation does not read the disk')),
};

const silentLogger: ScanLogger = { info: () => {}, warn: () => {} };

/** True where this platform can scan: Android's media store. (Web: see scanner.web.ts.) */
export function canScanDevice(): boolean {
  return Platform.OS === 'android';
}

/**
 * Runs media-store rows through AudioFileManager.addAudioFile ("validate
 * early": type, name length, duplicates) and returns the rows it accepted
 * plus how many it skipped. There is no header for a media-store row, so the
 * content signature check does not apply here.
 */
export function validateMediaRows(
  rows: readonly MediaRow[],
  logger: ScanLogger = silentLogger,
): { accepted: MediaRow[]; skipped: number } {
  const manager = new AudioFileManager(NO_DISK_ACCESS, [MEDIA_STORE_ROOT], DEFAULT_SCAN_LIMITS, logger);
  const accepted: MediaRow[] = [];
  let skipped = 0;
  for (const row of rows) {
    // A file name must be ONE plain path segment (joinPosixPath refuses "/",
    // backslash, ".", ".." and NUL). Anything else could point the validated
    // path at another folder, so it is refused and logged as a blocked path
    // (CWE-22 / CWE-59). An id of "." or ".." collapses the folder and then
    // fails AudioFileManager's approved-root check instead.
    const folder = `${MEDIA_STORE_ROOT}/${encodeURIComponent(String(row.id))}`;
    const path = typeof row.filename === 'string' ? joinPosixPath(folder, row.filename) : null;
    if (!path) {
      if (typeof row.filename === 'string') {
        logger.warn('[security] Blocked media-store file name that is not a plain name', { id: row.id });
      }
      skipped++;
      continue;
    }
    const result = manager.addAudioFile({ path, sizeBytes: UNKNOWN_SIZE_BYTES });
    if (result.ok) accepted.push(row);
    else skipped++;
  }
  return { accepted, skipped };
}

/**
 * Finds every audio file Android knows about.
 *
 * iPhones don't let apps browse the phone's music or files, so on iOS this
 * returns 'unsupported' and the app uses importFromFiles() instead.
 *
 * Every row is validated by AudioFileManager, then clips under 30 seconds
 * (ringtones, notification sounds) are dropped. Never throws.
 */
export async function scanDevice(logger: ScanLogger = silentLogger): Promise<ScanResult> {
  if (Platform.OS !== 'android') return { ok: false, reason: 'unsupported' };

  try {
    const permission = await requestPermissionsAsync(false, ['audio']);
    if (!permission.granted) return { ok: false, reason: 'permission' };

    const rows = await new Query()
      .eq(AssetField.MEDIA_TYPE, MediaType.AUDIO)
      .limit(MEDIA_QUERY_LIMIT)
      .exeForMetadata();

    const { accepted } = validateMediaRows(rows, logger);
    const tracks = rowsToTracks(accepted);
    return {
      ok: true,
      tracks,
      report: { found: rows.length, added: tracks.length, skipped: rows.length - tracks.length, errors: 0 },
    };
  } catch (e: any) {
    return { ok: false, reason: 'error', message: String(e?.message ?? e) };
  }
}

/**
 * Lets the person pick audio files (from the Files app, iCloud Drive,
 * Downloads, etc.). Picked files are copied into the app so they keep working.
 */
export async function importFromFiles(): Promise<Track[]> {
  const result = await DocumentPicker.getDocumentAsync({
    type: 'audio/*',
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];

  const musicDir = importedMusicFolder();
  if (!musicDir.exists) musicDir.create();

  const tracks: Track[] = [];
  for (const picked of result.assets) {
    try {
      const safeName = picked.name.replace(/[^\w.\- ()]/g, '_');
      const dest = new File(musicDir, `${Date.now()}-${tracks.length}-${safeName}`);
      if (!isInsideFolder(musicDir.uri, dest.uri)) {
        console.warn('[security] Refused to import outside the music folder:', picked.name);
        continue;
      }
      await new File(picked.uri).copy(dest);

      const { title, artist } = parseFilename(picked.name);
      tracks.push({
        id: dest.uri,
        uri: dest.uri,
        fileName: safeName,
        title,
        artist,
        duration: 0,
        addedAt: Date.now(),
        source: 'imported',
      });
    } catch (e) {
      console.warn('Could not import', picked.name, e);
    }
  }
  return tracks;
}

/** The only folder imported songs are copied into or deleted from. */
function importedMusicFolder(): Directory {
  return new Directory(Paths.document, 'music');
}

/**
 * Deletes an imported file's copy from app storage. The URI comes from the
 * saved library, so a tampered or corrupted entry must never be able to point
 * the delete at another file (CWE-59). Returns true if a file was deleted.
 */
export function deleteImportedFile(track: Track): boolean {
  if (track.source !== 'imported') return false;
  if (!isInsideFolder(importedMusicFolder().uri, track.uri)) {
    console.warn('[security] Refused to delete a file outside the music folder:', track.uri);
    return false;
  }
  try {
    const f = new File(track.uri);
    if (!f.exists) return false;
    f.delete();
    return true;
  } catch (e) {
    console.warn('Could not delete', track.uri, e);
    return false;
  }
}
