
import { File, Paths } from 'expo-file-system';
import type { Playlist, Track } from '../types';
import { normalizePreferences, type RecommendationPreferences } from './recommendations';

// Data saved locally on the user's phone
export type SavedState = {
  tracks: Track[];
  recentIds: string[];
  playlists: Playlist[];
  recommendationPreferences?: RecommendationPreferences;
};

// Location of the saved music library
function libraryFile() {
  return new File(Paths.document, 'library.json');
}

async function readLibraryFile(): Promise<string | null> {
  const file = libraryFile();
  return file.exists ? file.text() : null;
}

// Load saved songs and playlists when EchoVault opens
export async function loadSavedState(): Promise<SavedState | null> {
  try {
    const contents = await readLibraryFile();
    if (contents === null) return null;

    const parsed = JSON.parse(contents);
    const tracks: Track[] = Array.isArray(parsed.tracks) ? parsed.tracks : [];
    return {
      recommendationPreferences: normalizePreferences(parsed.recommendationPreferences),
      tracks,

      recentIds: Array.isArray(parsed.recentIds)
        ? parsed.recentIds
        : [],

      playlists: Array.isArray(parsed.playlists)
        ? parsed.playlists
        : [],
    };
  } catch (e) {
    console.warn('Could not load saved library', e);
    throw e;
  }
}

// Save the music library and playlists locally
let pendingSave: Promise<void> = Promise.resolve();

export function saveState(state: SavedState): Promise<void> {
  const contents = JSON.stringify(state);
  const save = pendingSave.catch(() => {}).then(async () => {
    const file = libraryFile();

    if (!file.exists) {
      file.create();
    }

    await file.write(contents);
  });
  pendingSave = save;
  return save;
}
