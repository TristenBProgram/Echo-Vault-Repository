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
 * - emits    `scan.completed`        after a successful scan ({ count, found, added, skipped, errors })
 *
 * Scan reliability (99% monthly SLO): a scan always ends with a clear notice
 * ("Scan finished: N songs added, M skipped." or "Scan failed. Your library is
 * safe — try again later."); a cancelled folder pick shows nothing; and a
 * failed scan never touches the library, so nothing is ever lost to a bad scan.
 * - emits    `track.removed`         when a song is removed (playlists/recs clean up)
 * - emits    `library.changed`       whenever songs or recents change, carrying both
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { bus } from '../events/bus';
import { logger } from '../adapters/logger';
import * as media from '../adapters/mediaSource';
import { diffById } from '../lib/diff';
import { SCAN_FAILED_NOTICE, scanFinishedNotice } from '../lib/scanNotice';
import { addRecent, mergeFolderScan, mergeScan } from '../lib/tracks';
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
    let result: media.ScanResult;
    try {
      result = await media.scanDevice();
    } catch (e) {
      // scanDevice never throws by contract; this guard keeps a broken
      // adapter from leaving the spinner on or the store half-updated.
      result = { ok: false, reason: 'error', message: e instanceof Error ? e.message : String(e) };
    } finally {
      setScanning(false);
    }

    if (!result.ok) {
      // Closing the folder picker is a choice, not a failure: no notice.
      if (result.reason === 'cancelled') {
        logger.info('scan.cancelled');
        return;
      }
      // Failure path: the library state is deliberately NOT touched here.
      logger.warn('scan.failed', { reason: result.reason, message: result.message });
      if (!showNotice) return;
      if (result.reason === 'permission') {
        setNotice('Allow access to music and audio in Settings so I can find your songs.');
      } else if (result.reason === 'unsupported') {
        setNotice('iPhone doesn’t let apps scan for files. Tap “Add from Files” to pick your music.');
      } else {
        setNotice(SCAN_FAILED_NOTICE);
      }
      return;
    }

    const known = new Set(tracksRef.current.map(t => t.id));
    const added = result.tracks.filter(t => !known.has(t.id)).length;
    const report = result.report ?? { found: result.tracks.length, added: result.tracks.length, skipped: 0, errors: 0 };
    const summary = {
      count: result.tracks.length,
      found: report.found,
      added,
      skipped: report.skipped,
      errors: report.errors,
    };

    // Android's media store is the full truth about device songs, so its scan
    // replaces them; a web folder scan only adds (it knows one folder).
    const merge = Platform.OS === 'web' ? mergeFolderScan : mergeScan;
    setTracks(prev => merge(prev, result.tracks));
    logger.info('scan.finished', summary);
    bus.emit('scan.completed', summary);
    if (showNotice) setNotice(scanFinishedNotice(summary));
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
    try {
      const added = await media.importFromFiles();
      if (added.length) setTracks(prev => [...prev, ...added]);
    } catch {
      setNotice('The selected audio could not be saved. Check available storage and try again.');
    }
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
