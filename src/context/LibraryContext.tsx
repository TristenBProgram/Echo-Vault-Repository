/**
 * LIBRARY FACADE (boundary between the Presentation and State layers).
 *
 * Screens were written against one big `useLibrary()` object. The state now
 * lives in three independent stores (LibraryStore, PlaylistStore, RecsStore);
 * this facade reads all three and returns the same `LibraryContextValue`
 * shape as before, so screens keep working unchanged. It only reads stores
 * and derives views (artists, recents, playlist songs) with pure domain
 * helpers; it holds no state of its own.
 */
import React, { useCallback, useMemo } from 'react';
import type { Recommendation, RecommendationOptions, RecommendationPreferences } from '../lib/recommendations';
import { isPlaylistNameUnique, validatePlaylistName } from '../lib/playlistCreate';
import { getPlaylistTracks } from '../lib/playlists';
import { groupArtists, recentlyAdded, resolveRecent, type Artist } from '../lib/tracks';
import type { Playlist, PlaylistCategory, Track } from '../types';
import { LibraryStoreProvider, useLibraryStore } from '../stores/LibraryStore';
import { PlaylistStoreProvider, usePlaylistStore } from '../stores/PlaylistStore';
import { RecsStoreProvider, useRecsStore } from '../stores/RecsStore';
import { RepositoryProvider } from '../stores/RepositoryProvider';
import type { Repository } from '../adapters/repository';

export type { Artist };

/** Where the library is stored on web ('server' | 'browser'); null on the phone. */
export { useStorageMode } from '../stores/RepositoryProvider';

/** The combined library API that screens use via `useLibrary()`. */
export type LibraryContextValue = {
  tracks: Track[];
  artists: Artist[];
  recentlyAdded: Track[];
  recentlyPlayed: Track[];
  recommendations: Recommendation[];
  recommendationPreferences: RecommendationPreferences;
  getRecommendations: (options?: RecommendationOptions) => Recommendation[];
  recommendationFeedback: (id: string, action: 'like' | 'hide' | 'restore') => void;
  ready: boolean;
  scanning: boolean;
  /** Human-readable message from the last scan, if something went wrong. */
  notice: string | null;
  canScan: boolean;
  scan: () => Promise<void>;
  importFiles: () => Promise<void>;
  addImportedTracks: (newTracks: Track[]) => void;
  removeTrack: (id: string) => void;
  markPlayed: (id: string) => void;
  setDuration: (id: string, seconds: number) => void;

  // Playlist Organizer
  playlists: Playlist[];
  createNewPlaylist: (name: string, category: PlaylistCategory) => boolean;
  importPlaylist: (name: string, category: PlaylistCategory, trackIds: string[]) => void;
  deletePlaylist: (id: string) => void;
  renameExistingPlaylist: (id: string, name: string) => boolean;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  getTracksForPlaylist: (playlistId: string) => Track[];
};

/**
 * Provides the repository session plus the three library stores. The app's
 * root layout composes these providers itself; this wrapper keeps older
 * imports (and tests) working. Pass `repository` to inject one in tests.
 */
export function LibraryProvider({ children, repository }: { children: React.ReactNode; repository?: Repository }) {
  return (
    <RepositoryProvider repository={repository}>
      <LibraryStoreProvider>
        <PlaylistStoreProvider>
          <RecsStoreProvider>{children}</RecsStoreProvider>
        </PlaylistStoreProvider>
      </LibraryStoreProvider>
    </RepositoryProvider>
  );
}

/** The whole library API, combined from the library, playlist and recommendation stores. */
export function useLibrary(): LibraryContextValue {
  const library = useLibraryStore();
  const playlistStore = usePlaylistStore();
  const recs = useRecsStore();
  const { tracks, recentIds } = library;
  const { playlists, createNewPlaylist: createPlaylist, renameExistingPlaylist: renamePlaylist } = playlistStore;

  const createNewPlaylist = useCallback((name: string, category: PlaylistCategory) => {
    if (!validatePlaylistName(name) || !isPlaylistNameUnique(name, playlists)) return false;
    createPlaylist(name, category);
    return true;
  }, [createPlaylist, playlists]);

  const renameExistingPlaylist = useCallback((id: string, name: string) => {
    if (!validatePlaylistName(name) || !isPlaylistNameUnique(name, playlists, id)) return false;
    renamePlaylist(id, name);
    return true;
  }, [renamePlaylist, playlists]);

  // Uses the library's own (freshest) track list rather than a store's copy.
  const getTracksForPlaylist = useCallback((playlistId: string): Track[] => {
    const playlist = playlists.find(p => p.id === playlistId);
    return playlist ? getPlaylistTracks(playlist, tracks) : [];
  }, [playlists, tracks]);

  const artists = useMemo(() => groupArtists(tracks), [tracks]);
  const added = useMemo(() => recentlyAdded(tracks), [tracks]);
  const played = useMemo(() => resolveRecent(recentIds, tracks), [recentIds, tracks]);

  return useMemo<LibraryContextValue>(() => ({
    tracks,
    artists,
    recentlyAdded: added,
    recentlyPlayed: played,
    recommendations: recs.recommendations,
    recommendationPreferences: recs.recommendationPreferences,
    getRecommendations: recs.getRecommendations,
    recommendationFeedback: recs.recommendationFeedback,
    ready: library.ready,
    scanning: library.scanning,
    notice: library.notice,
    canScan: library.canScan,
    scan: library.scan,
    importFiles: library.importFiles,
    addImportedTracks: library.addImportedTracks,
    removeTrack: library.removeTrack,
    markPlayed: library.markPlayed,
    setDuration: library.setDuration,

    playlists,
    createNewPlaylist,
    importPlaylist: playlistStore.importPlaylist,
    deletePlaylist: playlistStore.deletePlaylist,
    renameExistingPlaylist,
    addTrackToPlaylist: playlistStore.addTrackToPlaylist,
    removeTrackFromPlaylist: playlistStore.removeTrackFromPlaylist,
    getTracksForPlaylist,
  }), [tracks, artists, added, played, recs, library, playlists, playlistStore, createNewPlaylist, renameExistingPlaylist, getTracksForPlaylist]);
}
