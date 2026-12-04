
import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { Playlist, Track } from '../types';
import { normalizePreferences, type RecommendationPreferences } from './recommendations';
import { getBrowserAudioUri, isBrowserAudioId } from './browserAudioStorage';

const WEB_LIBRARY_KEY = 'echo-vault:library';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTrack(value: unknown): value is Track {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.uri === 'string' &&
    typeof value.title === 'string' &&
    typeof value.artist === 'string' &&
    typeof value.duration === 'number' &&
    typeof value.addedAt === 'number' &&
    (value.source === 'device' || value.source === 'imported');
}

// Load saved songs and playlists when EchoVault opens
export async function loadSavedState(): Promise<SavedState | null> {
  try {
    let contents: string | null;
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') throw new Error('Browser storage is unavailable during server rendering.');
      contents = window.localStorage.getItem(WEB_LIBRARY_KEY);
    } else {
      const file = libraryFile();
      if (!file.exists) return null;
      contents = await file.text();
    }
    if (contents === null) return null;

    const parsed: unknown = JSON.parse(contents);
    if (!isRecord(parsed)) return null;
    const tracks = await Promise.all(
      (Array.isArray(parsed.tracks) ? parsed.tracks : []).map(async (value): Promise<Track | null> => {
        if (!isTrack(value)) return null;
        if (Platform.OS !== 'web' || !isBrowserAudioId(value.id)) return value;
        try {
          const uri = await getBrowserAudioUri(value.id);
          if (uri) return { ...value, uri };
          console.warn('Saved browser audio is missing', value.id);
        } catch (e) {
          console.warn('Could not restore browser audio', value.id, e);
        }
        return null;
      }),
    );

    return {
      recommendationPreferences: normalizePreferences(parsed.recommendationPreferences),
      tracks: tracks.filter((track): track is Track => track !== null),
      recentIds: Array.isArray(parsed.recentIds)
        ? parsed.recentIds
        : [],

      playlists: Array.isArray(parsed.playlists)
        ? parsed.playlists
        : [],
    };
  } catch (e) {
    console.warn('Could not load saved library', e);
    return null;
  }
}

// Save the music library and playlists locally
export function saveState(state: SavedState) {
  try {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') throw new Error('Browser storage is unavailable during server rendering.');
      const savedState = {
        ...state,
        tracks: state.tracks.map(track =>
          isBrowserAudioId(track.id) ? { ...track, uri: track.id } : track,
        ),
      };
      window.localStorage.setItem(WEB_LIBRARY_KEY, JSON.stringify(savedState));
      return;
    }

    const file = libraryFile();
    if (!file.exists) file.create();
    file.writeSync(JSON.stringify(state));
  } catch (e) {
    console.warn('Could not save library', e);
  }
}
