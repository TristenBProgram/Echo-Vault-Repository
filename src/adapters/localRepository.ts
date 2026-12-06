/**
 * LOCAL REPOSITORY (Data & Platform adapter layer).
 *
 * Implements the granular `Repository` interface on top of the existing
 * whole-file storage in `lib/storage` (a JSON file on the phone, localStorage
 * in the browser via `storage.web.ts`). It keeps an in-memory copy of the
 * saved library, applies each granular change to that copy, and writes the
 * whole copy back. Writes run one at a time, in the order they were made, so
 * an older save can never overwrite a newer one.
 */
import { loadSavedState, saveState, type SavedState } from '../lib/storage';
import { normalizePreferences } from '../lib/recommendations';
import { addRecent } from '../lib/tracks';
import type { LibrarySnapshot, Repository } from './repository';

const emptySnapshot = (): LibrarySnapshot => ({
  tracks: [], recentIds: [], playlists: [], preferences: normalizePreferences(null),
});

/** Inserts or replaces items by id, keeping existing items in place and appending new ones. */
function upsertById<T extends { id: string }>(list: T[], items: T[]): T[] {
  const incoming = new Map(items.map(item => [item.id, item]));
  const updated = list.map(item => incoming.get(item.id) ?? item);
  const known = new Set(list.map(item => item.id));
  // Later duplicates in `items` win, matching "last write wins".
  return [...updated, ...[...incoming.values()].filter(item => !known.has(item.id))];
}

/** Creates a repository backed by `loadSavedState`/`saveState` from `lib/storage`. */
export function createLocalRepository(): Repository {
  let snapshot: LibrarySnapshot = emptySnapshot();
  // The save currently running (or null when idle); new saves queue behind it.
  let pending: Promise<void> | null = null;

  /** Applies `change` to the in-memory copy, then persists the whole copy. */
  function commit(change: (current: LibrarySnapshot) => LibrarySnapshot): Promise<void> {
    snapshot = change(snapshot);
    // Capture the state now so this save stores exactly this change's result.
    const state: SavedState = {
      tracks: snapshot.tracks,
      recentIds: snapshot.recentIds,
      playlists: snapshot.playlists,
      recommendationPreferences: snapshot.preferences,
    };
    // Start immediately when idle; otherwise wait for the previous save
    // (whether it worked or not) so writes land in order.
    const write = pending
      ? pending.catch(() => {}).then(() => saveState(state))
      : saveState(state);
    pending = write;
    const clear = () => {
      if (pending === write) pending = null;
    };
    write.then(clear, clear);
    return write;
  }

  return {
    async load() {
      const saved = await loadSavedState();
      snapshot = saved
        ? {
          tracks: saved.tracks,
          recentIds: saved.recentIds,
          playlists: saved.playlists,
          // Old or hand-edited files may hold malformed feedback; never trust it raw.
          preferences: normalizePreferences(saved.recommendationPreferences),
        }
        : emptySnapshot();
      return saved ? { ...snapshot } : null;
    },
    saveTracks(tracks) {
      return commit(s => ({ ...s, tracks: upsertById(s.tracks, tracks) }));
    },
    deleteTrack(id) {
      // A removed song also leaves the play history, as it always has.
      return commit(s => ({
        ...s,
        tracks: s.tracks.filter(t => t.id !== id),
        recentIds: s.recentIds.filter(x => x !== id),
      }));
    },
    recordPlay(trackId) {
      return commit(s => ({ ...s, recentIds: addRecent(s.recentIds, trackId) }));
    },
    savePlaylist(playlist) {
      return commit(s => ({ ...s, playlists: upsertById(s.playlists, [playlist]) }));
    },
    deletePlaylist(id) {
      return commit(s => ({ ...s, playlists: s.playlists.filter(p => p.id !== id) }));
    },
    savePreferences(preferences) {
      return commit(s => ({ ...s, preferences }));
    },
  };
}
