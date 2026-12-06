
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Alert, Platform } from 'react-native';
import { deleteImportedFile, importFromFiles, scanDevice } from '../lib/scanner';
import { loadSavedState, saveState } from '../lib/storage';
import {
  recommendTracks, normalizePreferences, updateRecommendationFeedback,
  type Recommendation, type RecommendationOptions, type RecommendationPreferences,
} from '../lib/recommendations';
import {
  addRecent,
  groupArtists,
  mergeScan,
  recentlyAdded,
  resolveRecent,
  type Artist,
} from '../lib/tracks';
import type { Playlist, PlaylistCategory, Track } from '../types';

import { validatePlaylistName } from '../lib/playlistCreate';
import {
  addTrackToPlaylists,
  getPlaylistTracks,
  createPlaylist as makePlaylist,
  deletePlaylist as removePlaylist,
  removeSongFromPlaylist,
  renamePlaylist,
  updatePlaylist,
} from '../lib/playlists';

export type { Artist };

type LibraryContextValue = {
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
  deletePlaylist: (id: string) => void;
  renameExistingPlaylist: (id: string, name: string) => boolean;
  addTrackToPlaylist: (
    playlistId: string,
    trackId: string
  ) => void;
  removeTrackFromPlaylist: (
    playlistId: string,
    trackId: string
  ) => void;
  getTracksForPlaylist: (playlistId: string) => Track[];
};

const LibraryContext = createContext<LibraryContextValue | null>(null);

function showLibraryAlert(title: string, message: string) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n\n${message}`);
  } else {
    Alert.alert(title, message);
  }
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [recommendationPreferences, setRecommendationPreferences] = useState<RecommendationPreferences>(
    () => normalizePreferences(null),
  );
  const [ready, setReady] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const loaded = useRef(false);
  const storageWarningShown = useRef(false);

  // Playlist Organizer state
  const [playlists, setPlaylists] = useState<Playlist[]>([]);

  // Load what we saved last time, then quietly rescan on Android so new
  // downloads show up without the person having to do anything.
  useEffect(() => {
    (async () => {
      let saved;
      try {
        saved = await loadSavedState();
      } catch {
        setReady(true);
        showLibraryAlert('Library unavailable', 'Your saved library could not be opened. Changes will not be saved during this session. Restart the app to try again.');
        return;
      }
      if (saved) {
        setTracks(saved.tracks);
        setRecentIds(saved.recentIds);
        setPlaylists(saved.playlists);
        setRecommendationPreferences(normalizePreferences(saved.recommendationPreferences));
      }
      loaded.current = true;
      setReady(true);
      if (Platform.OS === 'android' && saved?.tracks.some(t => t.source === 'device')) {
        runScan(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save whenever the library or playlists change.
  useEffect(() => {
    if (!loaded.current) return;
    saveState({ tracks, recentIds, playlists, recommendationPreferences }).then(() => {
      storageWarningShown.current = false;
    }).catch(() => {
      if (!storageWarningShown.current) {
        storageWarningShown.current = true;
        showLibraryAlert('Changes not saved', 'Your library and playlist changes could not be saved. Check available storage and try another change.');
      }
    });
  }, [tracks, recentIds, playlists, recommendationPreferences]);

  const runScan = useCallback(async (showNotice: boolean) => {
    setScanning(true);
    if (showNotice) setNotice(null);
    const result = await scanDevice();
    setScanning(false);

    if (!result.ok) {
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
    if (showNotice && result.tracks.length === 0) {
      setNotice('No audio files found on this phone yet.');
    }
  }, []);

  const scan = useCallback(() => runScan(true), [runScan]);

  const importFiles = useCallback(async () => {
    setNotice(null);
    try {
      const added = await importFromFiles();
      if (added.length) setTracks(prev => [...prev, ...added]);
    } catch {
      showLibraryAlert('Import failed', 'The selected audio could not be saved. Check available storage and try again.');
    }
  }, []);

  const addImportedTracks = useCallback((newTracks: Track[]) => {
    if (newTracks.length) setTracks(prev => [...prev, ...newTracks]);
  }, []);

  const removeTrack = useCallback((id: string) => {
    setTracks(prev => {
      const t = prev.find(x => x.id === id);
      if (t) deleteImportedFile(t);
      return prev.filter(x => x.id !== id);
    });
    setRecentIds(prev => prev.filter(x => x !== id));
    setRecommendationPreferences(prev => ({
      likedIds: prev.likedIds.filter(value => value !== id),
      hiddenIds: prev.hiddenIds.filter(value => value !== id),
    }));
  }, []);

  const markPlayed = useCallback((id: string) => {
    setRecentIds(prev => addRecent(prev, id));
  }, []);

  const setDuration = useCallback((id: string, seconds: number) => {
    setTracks(prev =>
      prev.map(t => (t.id === id && Math.abs(t.duration - seconds) > 1 ? { ...t, duration: seconds } : t)),
    );
  }, []);

  const getRecommendations = useCallback((options: RecommendationOptions = {}) =>
    recommendTracks(tracks, recentIds, 20, { ...options, preferences: recommendationPreferences }),
  [tracks, recentIds, recommendationPreferences]);
  const recommendations = useMemo(() => getRecommendations(), [getRecommendations]);
  const recommendationFeedback = useCallback((id: string, action: 'like' | 'hide' | 'restore') => {
    if (!tracks.some(track => track.id === id)) return;
    setRecommendationPreferences(prev => updateRecommendationFeedback(prev, id, action));
  }, [tracks]);

  const createNewPlaylist = useCallback((name: string, category: PlaylistCategory) => {
    if (!validatePlaylistName(name)) return false;

    const playlist = makePlaylist(name, category);
    setPlaylists(prev => [...prev, playlist]);
    return true;
  }, []);

  const deletePlaylist = useCallback((id: string) => {
    setPlaylists(prev => removePlaylist(prev, id));
  }, []);

  const renameExistingPlaylist = useCallback((id: string, name: string) => {
    if (!validatePlaylistName(name)) return false;

    setPlaylists(prev => updatePlaylist(prev, id, playlist => renamePlaylist(playlist, name)));
    return true;
  }, []);

  const addTrackToPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists(prev => addTrackToPlaylists(prev, playlistId, trackId, tracks));
  }, [tracks]);

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists(prev => updatePlaylist(prev, playlistId, playlist => removeSongFromPlaylist(playlist, trackId)));
  }, []);

  // Get the actual songs belonging to a playlist
  const getTracksForPlaylist = useCallback((
    playlistId: string
  ): Track[] => {
    const playlist = playlists.find(
      p => p.id === playlistId
    );

    if (!playlist) return [];

    return getPlaylistTracks(playlist, tracks);
  }, [playlists, tracks]);

  const value = useMemo<LibraryContextValue>(() => {
    return {
      tracks,
      artists: groupArtists(tracks),
      recentlyAdded: recentlyAdded(tracks),
      recentlyPlayed: resolveRecent(recentIds, tracks),
      recommendations,
      recommendationPreferences,
      getRecommendations,
      recommendationFeedback,
      ready,
      scanning,
      notice,
      canScan: Platform.OS === 'android',
      scan,
      importFiles,
      addImportedTracks,
      removeTrack,
      markPlayed,
      setDuration,

      // Playlist Organizer
      playlists,
      createNewPlaylist,
      deletePlaylist,
      renameExistingPlaylist,
      addTrackToPlaylist,
      removeTrackFromPlaylist,
      getTracksForPlaylist,
    };
  }, [
    tracks,
    recentIds,
    recommendations,
    recommendationPreferences,
    getRecommendations,
    recommendationFeedback,
    ready,
    scanning,
    notice,
    scan,
    importFiles,
    addImportedTracks,
    removeTrack,
    markPlayed,
    setDuration,
    playlists,
    createNewPlaylist,
    deletePlaylist,
    renameExistingPlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    getTracksForPlaylist,
  ]);

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary() {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error('useLibrary must be used inside LibraryProvider');
  return ctx;
}
