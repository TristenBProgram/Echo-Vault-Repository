/**
 * REPOSITORY (Data & Platform adapter layer).
 *
 * The contract between the State layer and wherever the library is stored.
 * Stores never touch files, localStorage or the network directly: they read
 * once with `load()` and then report each change with a small, granular call
 * (save these tracks, delete that playlist, ...). Granular calls map cleanly
 * onto REST endpoints, so a server-backed repository can replace the local
 * one without changing any store.
 *
 * Stores must obtain the repository only through `createRepository()`. Metro
 * resolves `repository.web.ts` instead of this file in the browser, so a web
 * build can return a different (e.g. REST) implementation from the same call.
 */
import type { RecommendationPreferences } from '../lib/recommendations';
import type { Playlist, Track } from '../types';
import { createLocalRepository } from './localRepository';

/** Everything the app persists, as returned by `Repository.load()`. */
export type LibrarySnapshot = {
  tracks: Track[]; recentIds: string[]; playlists: Playlist[];
  preferences: RecommendationPreferences;
};

/**
 * Where the library is kept, for display: on the EchoVault server, or only in
 * this browser. Only the web repository reports it.
 */
export type StorageMode = 'server' | 'browser';

/**
 * Persistence operations used by the stores. Every write rejects if the change
 * could not be stored, so the caller can tell the person.
 */
export interface Repository {
  /** Reads everything saved. Resolves to null when nothing has been saved yet; rejects if storage can't be read. */
  load(): Promise<LibrarySnapshot | null>;          // null = nothing saved yet
  /** Inserts or replaces tracks, matched by id. */
  saveTracks(tracks: Track[]): Promise<void>;        // upsert by id
  /** Removes a track (and its play history entry). */
  deleteTrack(id: string): Promise<void>;
  /** Records a play: newest first, no duplicates, at most 20 (the `addRecent` rule in lib/tracks). */
  recordPlay(trackId: string): Promise<void>;        // newest-first, distinct, max 20 (same rule as addRecent in src/lib/tracks.ts)
  /** Inserts or replaces a playlist, matched by id. */
  savePlaylist(playlist: Playlist): Promise<void>;   // upsert by id
  /** Removes a playlist (its songs stay in the library). */
  deletePlaylist(id: string): Promise<void>;
  /** Replaces the recommendation likes/hides. */
  savePreferences(preferences: RecommendationPreferences): Promise<void>;
  /** Where data is stored, once `load()` has decided (null before). Optional: only the web repository has it. */
  storageMode?(): StorageMode | null;
}

/** Returns the repository this platform should use: on-device storage. */
export function createRepository(): Repository {
  return createLocalRepository();
}
