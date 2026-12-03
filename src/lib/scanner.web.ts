/**
 * Web version of scanner.ts (Metro loads this file in the browser).
 *
 * A browser can't scan the computer for music, so songs are added by picking
 * files. Each picked file's audio is saved in IndexedDB so it is still there
 * after the page reloads.
 */
import * as DocumentPicker from 'expo-document-picker';
import type { Track } from '../types';
import { parseFilename } from './format';
import type { ScanResult } from './scanner';
import { deleteAudio, isWebAudioId, pickedAudio, saveAudio } from './webAudioStore';

export type { ScanResult } from './scanner';

export async function scanDevice(): Promise<ScanResult> {
  return { ok: false, reason: 'unsupported' };
}

/** Lets the person pick audio files from their computer. */
export async function importFromFiles(): Promise<Track[]> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', multiple: true });
  if (result.canceled) return [];

  const tracks: Track[] = [];
  for (const picked of result.assets) {
    try {
      const audio = await pickedAudio(picked);
      const id = await saveAudio(audio);
      const { title, artist } = parseFilename(picked.name);
      tracks.push({
        id,
        uri: URL.createObjectURL(audio),
        fileName: picked.name.replace(/[^\w.\- ()]/g, '_'),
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

/** Deletes an imported song's saved audio from this browser. */
export function deleteImportedFile(track: Track) {
  if (track.source !== 'imported' || !isWebAudioId(track.id)) return;
  URL.revokeObjectURL(track.uri);
  deleteAudio(track.id).catch(e => console.warn('Could not delete', track.title, e));
}
