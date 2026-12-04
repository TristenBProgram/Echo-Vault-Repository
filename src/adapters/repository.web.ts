/**
 * Web version of repository.ts (Metro loads this file in the browser).
 *
 * On the first `load()` it asks the EchoVault backend whether it is up
 * (`GET {API}/health`, short timeout):
 * - reachable and healthy -> the remote (REST) repository, for the whole session;
 * - otherwise             -> the local browser repository (localStorage +
 *   IndexedDB), so the app works exactly as it does without a backend.
 *
 * The choice is made once per page load and never switches mid-session, so
 * writes always go where the library was read from. `storageMode()` reports
 * it so the UI can show "Synced to EchoVault server" / "Saved in this browser".
 *
 * The API base URL comes from `EXPO_PUBLIC_API_URL` (inlined by Expo at build
 * time; it must be read with static dot access), default
 * http://localhost:4000/api/v1.
 */
import { createLocalRepository } from './localRepository';
import { logger } from './logger';
import { createRemoteRepository } from './remoteRepository';
import type { LibrarySnapshot, Repository, StorageMode } from './repository';

export type { LibrarySnapshot, Repository, StorageMode } from './repository';

/** Where the backend lives unless EXPO_PUBLIC_API_URL says otherwise. */
export const DEFAULT_API_URL = 'http://localhost:4000/api/v1';

/** How long the health check may take before the browser fallback is used. */
export const HEALTH_TIMEOUT_MS = 2500;

/** Options for `createWebRepository` (all injectable for tests). */
export type WebRepositoryOptions = {
  apiUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  createRemote?: (apiUrl: string) => Repository;
  createLocal?: () => Repository;
};

/** True when `GET {apiUrl}/health` answers 200 with status "ok" within `timeoutMs`. */
export async function isServerHealthy(apiUrl: string, timeoutMs = HEALTH_TIMEOUT_MS, doFetch: typeof fetch = fetch): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await doFetch(`${apiUrl.replace(/\/+$/, '')}/health`, { signal: controller.signal });
    if (!response.ok) return false;
    const body = await response.json() as { status?: string };
    // 'degraded' means a service behind the gateway is down; loading would fail.
    return body?.status === 'ok';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** A repository that picks server or browser storage on its first `load()`. */
export function createWebRepository(options: WebRepositoryOptions = {}): Repository {
  const apiUrl = options.apiUrl ?? DEFAULT_API_URL;
  const createRemote = options.createRemote ?? ((url: string) => createRemoteRepository(url));
  const createLocal = options.createLocal ?? createLocalRepository;
  let chosen: Repository | null = null;
  let mode: StorageMode | null = null;

  /** The repository chosen by load(); writes before load are a programming error. */
  const active = (): Repository => {
    if (!chosen) throw new Error('Repository used before load()');
    return chosen;
  };

  return {
    async load(): Promise<LibrarySnapshot | null> {
      if (!chosen) {
        const healthy = await isServerHealthy(apiUrl, options.timeoutMs ?? HEALTH_TIMEOUT_MS, options.fetch ?? fetch);
        mode = healthy ? 'server' : 'browser';
        chosen = healthy ? createRemote(apiUrl) : createLocal();
        logger.info('repository.mode', { mode, apiUrl });
      }
      return chosen.load();
    },
    saveTracks: tracks => active().saveTracks(tracks),
    deleteTrack: id => active().deleteTrack(id),
    recordPlay: trackId => active().recordPlay(trackId),
    savePlaylist: playlist => active().savePlaylist(playlist),
    deletePlaylist: id => active().deletePlaylist(id),
    savePreferences: preferences => active().savePreferences(preferences),
    storageMode: () => mode,
  };
}

/** Returns the repository the browser should use: the server when reachable, else browser storage. */
export function createRepository(): Repository {
  return createWebRepository({ apiUrl: process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL });
}
