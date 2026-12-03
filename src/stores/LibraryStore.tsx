/**
 * LIBRARY STORE (State layer).
 *
 * Owns the songs in the library, the recently-played history, scanning and
 * importing, the scan notice, and the `ready` flag. It talks DOWN to the
 * media source (scan/import/delete files) and the repository (granular saves).
 *
 * Event wiring (it never calls another store):
 * - listens  `track.played`          -> adds the song to recents and records the play
 * - listens  `track.durationLearned` -> stores the real song length
 * - emits    `scan.completed`        after a successful scan
 * - emits    `track.removed`         when a song is removed (playlists/recs clean up)
 * - emits    `library.changed`       whenever songs or recents change, carrying both
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { bus } from '../events/bus';
import { logger } from '../adapters/logger';
import * as media from '../adapters/mediaSource';
import { diffById } from '../lib/diff';
import { addRecent, mergeScan } from '../lib/tracks';
import type { Track } from '../types';
import { useRepositorySession } from './RepositoryProvider';

/** Everything the LibraryStore provides. */
export type LibraryStoreValue = {
  tracks: Track[];
  /** Recently played track ids, newest first. */
  recentIds: string[];
  /** False until the saved library has been loaded (or failed to load). */
  ready: boolean;
  scanning: boolean;
  /** Human-readable message from the last scan or import, if something went wrong. */
  notice: string | null;
  canScan: boolean;
  scan: () => Promise<void>;
  importFiles: () => Promise<void>;
  /** Adds already-stored tracks (e.g. from QuickTransfer). */
  addImportedTracks: (newTracks: Track[]) => void;
  removeTrack: (id: string) => void;
  markPlayed: (id: string) => void;
  setDuration: (id: string, seconds: number) => void;
};

const LibraryStoreContext = createContext<LibraryStoreValue | null>(null);

/** Provides the LibraryStore. Must sit inside `RepositoryProvider`. */
export function LibraryStoreProvider({ children }: { children: React.ReactNode }) {
  const { onLoaded, persist } = useRepositorySession();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;
  // The track list as the repository last saw it; null until hydrated.
  const persistedTracks = useRef<Track[] | null>(null);

  const runScan = useCallback(async (showNotice: boolean) => {
    setScanning(true);
    if (showNotice) setNotice(null);
    const result = await media.scanDevice();
    setScanning(false);

    if (!result.ok) {
      logger.warn('scan.failed', { reason: result.reason, message: result.message });
      if (!showNotice) return;
      if (result.reason === 'permission') {
        setNotice('Allow access to music and audio in Settings so I can find your songs.');
      } else if (result.reason === 'unsupported') {
        setNotice('iPhone doesn’t let apps scan for files. Tap “Add from Files” to pick your music.');
      } else {
        setNotice(`Scan failed: ${result.message ?? 'unknown error'}`);
      }
      return;
    }

    setTracks(prev => mergeScan(prev, result.tracks));
    bus.emit('scan.completed', { count: result.tracks.length });
    if (showNotice && result.tracks.length === 0) {
      setNotice('No audio files found on this phone yet.');
    }
  }, []);

  // Take our slice of the saved library once it has loaded, then quietly
  // rescan on Android so new downloads show up without the person doing anything.
  useEffect(() => onLoaded(result => {
    if (persistedTracks.current) return;
    const saved = result.status === 'ready' ? result.snapshot : null;
    persistedTracks.current = saved?.tracks ?? tracksRef.current;
    if (saved) {
      setTracks(saved.tracks);
      setRecentIds(saved.recentIds);
    }
    setReady(true);
    if (Platform.OS === 'android' && saved?.tracks.some(t => t.source === 'device')) {
      runScan(false);
    }
  }), [onLoaded, runScan]);

  // Persist track changes as granular upserts/deletes (only what changed).
  const seenTracks = useRef(tracks);
  useEffect(() => {
    // Skip passes where the list itself didn't change. This matters on the
    // hydration pass: persistedTracks was just set but `tracks` is still the
    // initial empty list, which would otherwise look like "delete everything".
    if (seenTracks.current === tracks) return;
    seenTracks.current = tracks;
    const previous = persistedTracks.current;
    if (!previous || previous === tracks) return;
    persistedTracks.current = tracks;
    const { upserted, removedIds } = diffById(previous, tracks);
    if (upserted.length) persist(repo => repo.saveTracks(upserted));
    for (const id of removedIds) persist(repo => repo.deleteTrack(id));
  }, [tracks, persist]);

  // Share the new library with other stores (event-carried state transfer).
  useEffect(() => {
    if (ready) bus.emit('library.changed', { tracks, recentIds });
  }, [ready, tracks, recentIds]);

  const markPlayed = useCallback((id: string) => {
    setRecentIds(prev => addRecent(prev, id));
    persist(repo => repo.recordPlay(id));
  }, [persist]);

  const setDuration = useCallback((id: string, seconds: number) => {
    setTracks(prev =>
      prev.map(t => (t.id === id && Math.abs(t.duration - seconds) > 1 ? { ...t, duration: seconds } : t)),
    );
  }, []);

  // News from the player.
  useEffect(() => {
    const offPlayed = bus.on('track.played', ({ trackId }) => markPlayed(trackId));
    const offDuration = bus.on('track.durationLearned', ({ trackId, seconds }) => setDuration(trackId, seconds));
    return () => {
      offPlayed();
      offDuration();
    };
  }, [markPlayed, setDuration]);

  const scan = useCallback(() => runScan(true), [runScan]);

  const importFiles = useCallback(async () => {
    setNotice(null);
    const added = await media.importFromFiles();
    if (added.length) setTracks(prev => [...prev, ...added]);
  }, []);

  const addImportedTracks = useCallback((newTracks: Track[]) => {
    if (newTracks.length) setTracks(prev => [...prev, ...newTracks]);
  }, []);

  const removeTrack = useCallback((id: string) => {
    const track = tracksRef.current.find(x => x.id === id);
    if (track) media.deleteImportedFile(track);
    setTracks(prev => prev.filter(x => x.id !== id));
    // The repository's deleteTrack also drops the id from saved recents.
    setRecentIds(prev => prev.filter(x => x !== id));
    bus.emit('track.removed', { trackId: id });
  }, []);

  const value = useMemo<LibraryStoreValue>(() => ({
    tracks,
    recentIds,
    ready,
    scanning,
    notice,
    canScan: media.canScan(),
    scan,
    importFiles,
    addImportedTracks,
    removeTrack,
    markPlayed,
    setDuration,
  }), [tracks, recentIds, ready, scanning, notice, scan, importFiles, addImportedTracks, removeTrack, markPlayed, setDuration]);

  return <LibraryStoreContext.Provider value={value}>{children}</LibraryStoreContext.Provider>;
}

/** The LibraryStore. Must be used inside `LibraryStoreProvider`. */
export function useLibraryStore(): LibraryStoreValue {
  const ctx = useContext(LibraryStoreContext);
  if (!ctx) throw new Error('useLibraryStore must be used inside LibraryStoreProvider');
  return ctx;
}
