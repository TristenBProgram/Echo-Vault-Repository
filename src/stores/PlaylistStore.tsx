/**
 * PLAYLIST STORE (State layer).
 *
 * Owns the person's playlists and the actions on them (create, rename,
 * delete, add/remove songs). Playlist rules live in the domain layer
 * (`lib/playlists`); each change is saved through the repository as a single
 * playlist upsert or delete.
 *
 * Event wiring (it never calls another store):
 * - listens  `library.changed` -> remembers which songs exist, so only library songs can be added
 * - listens  `track.removed`   -> drops that song from every playlist holding it
 * - emits    `playlist.changed` for every create/rename/delete/song change
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { bus } from '../events/bus';
import { diffById } from '../lib/diff';
import { isPlaylistNameUnique } from '../lib/playlistCreate';
import {
  addSongToPlaylist,
  createPlaylist as makePlaylist,
  removeSongFromPlaylist,
  renamePlaylist,
} from '../lib/playlists';
import type { Playlist, PlaylistCategory } from '../types';
import { useRepositorySession } from './RepositoryProvider';

/** Everything the PlaylistStore provides. */
export type PlaylistStoreValue = {
  playlists: Playlist[];
  /** Creates an empty playlist. Throws if the name is blank. */
  createNewPlaylist: (name: string, category: PlaylistCategory) => void;
  /** Imports a playlist using only track ids that exist in this library. */
  importPlaylist: (name: string, category: PlaylistCategory, trackIds: string[]) => void;
  /** Deletes a playlist; its songs stay in the library. */
  deletePlaylist: (id: string) => void;
  /** Renames a playlist. Throws if the name is blank. */
  renameExistingPlaylist: (id: string, name: string) => void;
  /** Adds a library song to a playlist (ignored for unknown songs or duplicates). */
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  /** Removes a song from a playlist but keeps it in the library. */
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
};

const PlaylistStoreContext = createContext<PlaylistStoreValue | null>(null);

/** Provides the PlaylistStore. Must sit inside `RepositoryProvider`. */
export function PlaylistStoreProvider({ children }: { children: React.ReactNode }) {
  const { onLoaded, persist } = useRepositorySession();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  // Latest list, updated eagerly by `apply` so several changes in one tick
  // (e.g. a removed song leaving two playlists) build on each other.
  const playlistsRef = useRef(playlists);
  const apply = useCallback((next: Playlist[]) => {
    playlistsRef.current = next;
    setPlaylists(next);
  }, []);
  // Ids of the songs in the library, kept current by `library.changed`.
  const libraryIds = useRef<Set<string>>(new Set());
  // Playlists as the repository last saw them; null until hydrated.
  const persisted = useRef<Playlist[] | null>(null);

  // Take our slice of the saved library once it has loaded.
  useEffect(() => onLoaded(result => {
    if (persisted.current) return;
    const saved = result.status === 'ready' ? result.snapshot : null;
    persisted.current = saved?.playlists ?? playlistsRef.current;
    if (saved) apply(saved.playlists);
  }), [onLoaded, apply]);

  // Persist each changed playlist as one upsert/delete.
  const seen = useRef(playlists);
  useEffect(() => {
    // Skip passes where the list didn't change (notably the hydration pass).
    if (seen.current === playlists) return;
    seen.current = playlists;
    const previous = persisted.current;
    if (!previous || previous === playlists) return;
    persisted.current = playlists;
    const { upserted, removedIds } = diffById(previous, playlists);
    for (const playlist of upserted) persist(repo => repo.savePlaylist(playlist));
    for (const id of removedIds) persist(repo => repo.deletePlaylist(id));
  }, [playlists, persist]);

  /** Replaces one playlist and announces the change. */
  const update = useCallback((id: string, change: (p: Playlist) => Playlist, kind: 'renamed' | 'tracks') => {
    const current = playlistsRef.current.find(p => p.id === id);
    if (!current) return;
    // Run the domain rule here, not inside setState, so validation errors reach the caller.
    const next = change(current);
    if (next === current) return;
    apply(playlistsRef.current.map(p => (p.id === id ? next : p)));
    bus.emit('playlist.changed', { playlistId: id, change: kind });
  }, [apply]);

  // News from the library.
  useEffect(() => {
    const offChanged = bus.on('library.changed', ({ tracks }) => {
      libraryIds.current = new Set(tracks.map(t => t.id));
    });
    const offRemoved = bus.on('track.removed', ({ trackId }) => {
      // Only touch playlists that hold the song, so others keep their updatedAt.
      for (const p of playlistsRef.current) {
        if (p.trackIds.includes(trackId)) update(p.id, pl => removeSongFromPlaylist(pl, trackId), 'tracks');
      }
    });
    return () => {
      offChanged();
      offRemoved();
    };
  }, [update]);

  const createNewPlaylist = useCallback((name: string, category: PlaylistCategory) => {
    if (!isPlaylistNameUnique(name, playlistsRef.current)) {
      throw new Error('A playlist with this name already exists');
    }
    const playlist = makePlaylist(name, category);
    apply([...playlistsRef.current, playlist]);
    bus.emit('playlist.changed', { playlistId: playlist.id, change: 'created' });
  }, [apply]);

  const importPlaylist = useCallback((name: string, category: PlaylistCategory, trackIds: string[]) => {
    // Transferred playlists can have longer names than the organizer's input.
    let importedName = name;
    let suffix = 2;
    while (!isPlaylistNameUnique(importedName, playlistsRef.current)) {
      const ending = ` (${suffix})`;
      importedName = `${name.slice(0, 200 - ending.length)}${ending}`;
      suffix += 1;
    }
    const playlist = makePlaylist(importedName, category, 200);
    const availableIds = trackIds.filter(id => libraryIds.current.has(id));
    const imported = availableIds.reduce((current, trackId) => addSongToPlaylist(current, trackId), playlist);
    apply([...playlistsRef.current, imported]);
    bus.emit('playlist.changed', { playlistId: imported.id, change: 'created' });
  }, [apply]);

  const deletePlaylist = useCallback((id: string) => {
    if (!playlistsRef.current.some(p => p.id === id)) return;
    apply(playlistsRef.current.filter(p => p.id !== id));
    bus.emit('playlist.changed', { playlistId: id, change: 'deleted' });
  }, [apply]);

  const renameExistingPlaylist = useCallback((id: string, name: string) => {
    if (!isPlaylistNameUnique(name, playlistsRef.current, id)) {
      throw new Error('A playlist with this name already exists');
    }
    update(id, p => renamePlaylist(p, name), 'renamed');
  }, [update]);

  const addTrackToPlaylist = useCallback((playlistId: string, trackId: string) => {
    if (!libraryIds.current.has(trackId)) return;
    update(playlistId, p => addSongToPlaylist(p, trackId), 'tracks');
  }, [update]);

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    update(playlistId, p => removeSongFromPlaylist(p, trackId), 'tracks');
  }, [update]);

  const value = useMemo<PlaylistStoreValue>(() => ({
    playlists,
    createNewPlaylist,
    importPlaylist,
    deletePlaylist,
    renameExistingPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
  }), [playlists, createNewPlaylist, importPlaylist, deletePlaylist, renameExistingPlaylist, addTrackToPlaylist, removeTrackFromPlaylist]);

  return <PlaylistStoreContext.Provider value={value}>{children}</PlaylistStoreContext.Provider>;
}

/** The PlaylistStore. Must be used inside `PlaylistStoreProvider`. */
export function usePlaylistStore(): PlaylistStoreValue {
  const ctx = useContext(PlaylistStoreContext);
  if (!ctx) throw new Error('usePlaylistStore must be used inside PlaylistStoreProvider');
  return ctx;
}
