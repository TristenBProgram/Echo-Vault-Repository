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
import { deleteBrowserAudio, saveBrowserAudio } from './browserAudio';
import { parseFilename } from './format';
import { rowsToTracks } from './tracks';

export type ScanResult =
  | { ok: true; tracks: Track[] }
  | { ok: false; reason: 'unsupported' | 'permission' | 'error'; message?: string };

/**
 * Finds every audio file Android knows about.
 *
 * iPhones don't let apps browse the phone's music or files, so on iOS this
 * returns 'unsupported' and the app uses importFromFiles() instead.
 */
export async function scanDevice(): Promise<ScanResult> {
  if (Platform.OS !== 'android') return { ok: false, reason: 'unsupported' };

  try {
    const permission = await requestPermissionsAsync(false, ['audio']);
    if (!permission.granted) return { ok: false, reason: 'permission' };

    const rows = await new Query()
      .eq(AssetField.MEDIA_TYPE, MediaType.AUDIO)
      .limit(10000)
      .exeForMetadata();

    return { ok: true, tracks: rowsToTracks(rows) };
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
    base64: false,
  });
  if (result.canceled) return [];

  const musicDir = Platform.OS === 'web' ? null : new Directory(Paths.document, 'music');
  if (musicDir && !musicDir.exists) musicDir.create();

  const tracks: Track[] = [];
  let browserImportFailed = false;
  for (const picked of result.assets) {
    try {
      const safeName = picked.name.replace(/[^\w.\- ()]/g, '_');
      const location = musicDir
        ? await copyNativeAudio(picked.uri, musicDir, `${Date.now()}-${tracks.length}-${safeName}`)
        : picked.file && await saveBrowserAudio(picked.file);
      if (!location) {
        browserImportFailed = true;
        continue;
      }

      const { title, artist } = parseFilename(picked.name);
      tracks.push({
        ...location,
        fileName: safeName,
        title,
        artist,
        duration: 0,
        addedAt: Date.now(),
        source: 'imported',
      });
    } catch (e) {
      if (!musicDir) browserImportFailed = true;
      console.warn('Could not import', picked.name, e);
    } finally {
      // The picker creates its own temporary URL on web.
      if (!musicDir) URL.revokeObjectURL(picked.uri);
    }
  }
  if (browserImportFailed && !tracks.length) throw new Error('No selected audio could be saved');
  return tracks;
}

async function copyNativeAudio(uri: string, directory: Directory, name: string) {
  const destination = new File(directory, name);
  await new File(uri).copy(destination);
  return { id: destination.uri, uri: destination.uri };
}

/** Deletes an imported file's copy from app storage. */
export function deleteImportedFile(track: Track) {
  if (track.source !== 'imported') return;
  if (Platform.OS === 'web') {
    void deleteBrowserAudio(track.id, track.uri).catch(error => console.warn('Could not delete', track.id, error));
    return;
  }
  try {
    const f = new File(track.uri);
    if (f.exists) f.delete();
  } catch (e) {
    console.warn('Could not delete', track.uri, e);
  }
}
