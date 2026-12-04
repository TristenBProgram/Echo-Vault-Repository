/**
 * RECOMMENDATIONS STORE (State layer).
 *
 * Owns the person's recommendation feedback (liked / hidden songs) and the
 * current recommendation list. The ranking itself is pure domain logic in
 * `lib/recommendations`; this store only keeps its inputs current and saves
 * feedback through the repository.
 *
 * Event wiring (it never calls another store):
 * - listens  `library.changed` -> takes the new songs and play history and recomputes
 * - listens  `track.removed`   -> forgets likes/hides for that song
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { bus } from '../events/bus';
import {
  normalizePreferences,
  recommendTracks,
  updateRecommendationFeedback,
  type Recommendation,
  type RecommendationOptions,
  type RecommendationPreferences,
} from '../lib/recommendations';
import type { Track } from '../types';
import { useRepositorySession } from './RepositoryProvider';

/** Everything the RecsStore provides. */
export type RecsStoreValue = {
  /** The default (personal) mix, recomputed whenever its inputs change. */
  recommendations: Recommendation[];
  recommendationPreferences: RecommendationPreferences;
  /** A mix for a specific mode/variant, using the current feedback. */
  getRecommendations: (options?: RecommendationOptions) => Recommendation[];
  /** Likes, hides or restores a library song (ignored for unknown songs). */
  recommendationFeedback: (id: string, action: 'like' | 'hide' | 'restore') => void;
};

const RecsStoreContext = createContext<RecsStoreValue | null>(null);

/** Provides the RecsStore. Must sit inside `RepositoryProvider`. */
export function RecsStoreProvider({ children }: { children: React.ReactNode }) {
  const { onLoaded, persist } = useRepositorySession();
  const [preferences, setPreferences] = useState<RecommendationPreferences>(() => normalizePreferences(null));
  // The library as last announced by `library.changed`.
  const [library, setLibrary] = useState<{ tracks: Track[]; recentIds: string[] }>({ tracks: [], recentIds: [] });
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  // Feedback as the repository last saw it; null until hydrated.
  const persistedPrefs = useRef<RecommendationPreferences | null>(null);

  // Take our slice of the saved library once it has loaded.
  useEffect(() => onLoaded(result => {
    if (persistedPrefs.current) return;
    const saved = result.status === 'ready' && result.snapshot ? normalizePreferences(result.snapshot.preferences) : null;
    persistedPrefs.current = saved ?? preferencesRef.current;
    if (saved) setPreferences(saved);
  }), [onLoaded]);

  // Save feedback whenever it changes after hydration.
  const seenPrefs = useRef(preferences);
  useEffect(() => {
    // Skip passes where feedback didn't change (notably the hydration pass).
    if (seenPrefs.current === preferences) return;
    seenPrefs.current = preferences;
    if (!persistedPrefs.current || persistedPrefs.current === preferences) return;
    persistedPrefs.current = preferences;
    persist(repo => repo.savePreferences(preferences));
  }, [preferences, persist]);

  // News from the library.
  useEffect(() => {
    const offChanged = bus.on('library.changed', next => setLibrary(next));
    const offRemoved = bus.on('track.removed', ({ trackId }) => {
      setPreferences(prev => (prev.likedIds.includes(trackId) || prev.hiddenIds.includes(trackId)
        ? {
          likedIds: prev.likedIds.filter(value => value !== trackId),
          hiddenIds: prev.hiddenIds.filter(value => value !== trackId),
        }
        : prev));
    });
    return () => {
      offChanged();
      offRemoved();
    };
  }, []);

  const getRecommendations = useCallback((options: RecommendationOptions = {}) =>
    recommendTracks(library.tracks, library.recentIds, 20, { ...options, preferences }),
  [library, preferences]);
  const recommendations = useMemo(() => getRecommendations(), [getRecommendations]);

  const recommendationFeedback = useCallback((id: string, action: 'like' | 'hide' | 'restore') => {
    if (!library.tracks.some(track => track.id === id)) return;
    setPreferences(prev => updateRecommendationFeedback(prev, id, action));
  }, [library]);

  const value = useMemo<RecsStoreValue>(() => ({
    recommendations,
    recommendationPreferences: preferences,
    getRecommendations,
    recommendationFeedback,
  }), [recommendations, preferences, getRecommendations, recommendationFeedback]);

  return <RecsStoreContext.Provider value={value}>{children}</RecsStoreContext.Provider>;
}

/** The RecsStore. Must be used inside `RecsStoreProvider`. */
export function useRecsStore(): RecsStoreValue {
  const ctx = useContext(RecsStoreContext);
  if (!ctx) throw new Error('useRecsStore must be used inside RecsStoreProvider');
  return ctx;
}
