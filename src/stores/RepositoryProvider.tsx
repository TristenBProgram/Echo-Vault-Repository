/**
 * REPOSITORY SESSION (State layer infrastructure).
 *
 * Owns the single `Repository` instance that every store shares, loads the
 * saved library once at startup, and hands each store the loaded snapshot
 * (via `onLoaded`) so it can take its own slice (tracks, playlists,
 * preferences). Stores send their granular writes through `persist()`, which:
 * - skips writing until the library has loaded, and for the whole session if
 *   loading failed (so a broken file is never overwritten with an empty one);
 * - shows "Changes not saved" once when a write fails (shown again only after
 *   a later write has succeeded), and "Library unavailable" when loading fails.
 * It also shares where the library is stored (`useStorageMode()`), for
 * repositories that report it (web: EchoVault server or this browser).
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { showAlert } from '../lib/dialog';
import { logger } from '../adapters/logger';
import { createRepository, type LibrarySnapshot, type Repository, type StorageMode } from '../adapters/repository';

/** Outcome of the startup load: `ready` carries the snapshot (null = nothing saved yet). */
export type LoadResult =
  | { status: 'ready'; snapshot: LibrarySnapshot | null }
  | { status: 'failed' };

/** What stores get from `useRepositorySession()`. Both functions are stable. */
export type RepositorySession = {
  /**
   * Calls `callback` once with the load result: right away if loading already
   * finished, otherwise when it does. Returns an unsubscribe function.
   */
  onLoaded: (callback: (result: LoadResult) => void) => () => void;
  /** Runs one repository write, reporting failures to the person. */
  persist: (write: (repository: Repository) => Promise<void>) => void;
};

const SessionContext = createContext<RepositorySession | null>(null);
const ModeContext = createContext<StorageMode | null>(null);

/**
 * Provides the shared repository session. Pass `repository` to inject one
 * (tests); otherwise `createRepository()` picks the platform's repository.
 */
export function RepositoryProvider({ children, repository }: { children: React.ReactNode; repository?: Repository }) {
  const [repo] = useState(() => repository ?? createRepository());
  const result = useRef<LoadResult | null>(null);
  const listeners = useRef(new Set<(result: LoadResult) => void>());
  const warningShown = useRef(false);
  const [mode, setMode] = useState<StorageMode | null>(null);

  const finish = useCallback((outcome: LoadResult) => {
    result.current = outcome;
    setMode(repo.storageMode?.() ?? null);
    for (const listener of [...listeners.current]) listener(outcome);
    listeners.current.clear();
  }, [repo]);

  // Parent effects run after their children's, so every store has already
  // subscribed with onLoaded by the time loading starts here.
  useEffect(() => {
    let active = true;
    repo.load().then(
      snapshot => {
        if (active) finish({ status: 'ready', snapshot });
      },
      error => {
        if (!active) return;
        logger.error('library.load.failed', { error });
        finish({ status: 'failed' });
        showAlert('Library unavailable', 'Your saved library could not be opened. Changes will not be saved during this session. Restart the app to try again.');
      },
    );
    return () => {
      active = false;
    };
  }, [repo, finish]);

  const onLoaded = useCallback<RepositorySession['onLoaded']>(callback => {
    if (result.current) {
      callback(result.current);
      return () => {};
    }
    listeners.current.add(callback);
    return () => {
      listeners.current.delete(callback);
    };
  }, []);

  const persist = useCallback<RepositorySession['persist']>(write => {
    // Nothing is written before loading succeeds, or at all if it failed.
    if (result.current?.status !== 'ready') return;
    write(repo).then(() => {
      warningShown.current = false;
    }).catch(error => {
      logger.error('library.save.failed', { error });
      if (!warningShown.current) {
        warningShown.current = true;
        showAlert('Changes not saved', 'Your library and playlist changes could not be saved. Check your device storage and try another change.');
      }
    });
  }, [repo]);

  const value = useMemo(() => ({ onLoaded, persist }), [onLoaded, persist]);
  return (
    <SessionContext.Provider value={value}>
      <ModeContext.Provider value={mode}>{children}</ModeContext.Provider>
    </SessionContext.Provider>
  );
}

/** The shared repository session. Must be used inside `RepositoryProvider`. */
export function useRepositorySession(): RepositorySession {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useRepositorySession must be used inside RepositoryProvider');
  return ctx;
}

/**
 * Where the library is stored ('server' | 'browser'), once loading has
 * finished; null before that and on repositories that don't report it (the phone).
 */
export function useStorageMode(): StorageMode | null {
  return useContext(ModeContext);
}
