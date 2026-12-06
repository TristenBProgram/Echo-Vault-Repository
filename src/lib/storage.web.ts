/**
 * Web version of storage.ts (Metro loads this file in the browser).
 *
 * The library and playlists are saved as JSON in localStorage. Imported songs'
 * audio lives in IndexedDB (webAudioStore.ts), so on load each of those tracks
 * gets a fresh playable URL, and tracks whose audio is gone are dropped.
 */
import type { Track } from '../types';
import { normalizePreferences } from './recommendations';
import type { SavedState } from './storage';
import { audioUrlFor, isWebAudioId } from './webAudioStore';

export type { SavedState } from './storage';

const STORAGE_KEY = 'echovault:library';
const LEGACY_STORAGE_KEY = 'echovault-library';

async function restoreTracks(saved: unknown[]): Promise<Track[]> {
  const restored = await Promise.all(saved.map(async (value) => {
    const track = value as Track;
    if (!track || typeof track.id !== 'string') return null;
    if (!isWebAudioId(track.id)) return track;
    const uri = await audioUrlFor(track.id);
    return uri ? { ...track, uri } : null;
  }));
  return restored.filter((track): track is Track => track !== null);
}

// Load saved songs and playlists when EchoVault opens
export async function loadSavedState(): Promise<SavedState | null> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw === null) return null;

    const parsed = JSON.parse(raw);
    return {
      recommendationPreferences: normalizePreferences(parsed.recommendationPreferences),
      tracks: Array.isArray(parsed.tracks) ? await restoreTracks(parsed.tracks) : [],
      recentIds: Array.isArray(parsed.recentIds) ? parsed.recentIds : [],
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
    };
  } catch (e) {
    console.warn('Could not load saved library', e);
    throw e;
  }
}

// Save the music library and playlists in this browser
export async function saveState(state: SavedState): Promise<void> {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}
