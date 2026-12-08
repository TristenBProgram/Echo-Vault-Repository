/**
 * Web version of repository.ts (Metro loads this file in the browser).
 *
 * On the first `load()`, if server sync is turned on, it asks the EchoVault backend whether it is up
 * (`GET {API}/health`, short timeout):
 * - reachable and healthy -> the remote (REST) repository, for the whole session;
 * - otherwise             -> the local browser repository (localStorage +
 *   IndexedDB), so the app works exactly as it does without a backend.
 *
 * The choice is made once per page load and never switches mid-session, so
 * writes always go where the library was read from. `storageMode()` reports
 * it so the UI can show "Synced to EchoVault server" / "Saved in this browser".
 *
 * The backend is only tried when asked for (see `syncApiUrl`): open the app
 * with `?sync` to use http://localhost:4000/api/v1, or build it with
 * `EXPO_PUBLIC_API_URL` (inlined by Expo at build time; it must be read with
 * static dot access). Without either, no request is made.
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
  /** Backend to try; null means browser storage only, with no network request. */
  apiUrl?: string | null;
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
  const apiUrl = options.apiUrl === undefined ? DEFAULT_API_URL : options.apiUrl;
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
        const healthy = apiUrl !== null &&
          await isServerHealthy(apiUrl, options.timeoutMs ?? HEALTH_TIMEOUT_MS, options.fetch ?? fetch);
        mode = healthy ? 'server' : 'browser';
        chosen = healthy && apiUrl !== null ? createRemote(apiUrl) : createLocal();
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

/** Remembers that this browser should use the server (set by opening the app with ?sync). */
export const SYNC_FLAG_KEY = 'echovault.sync';

/**
 * The backend URL this page should try, or null to stay in the browser.
 *
 * The server is optional, so it is only contacted when asked for: when the
 * build sets EXPO_PUBLIC_API_URL, or when the app was opened with `?sync`
 * (remembered in this browser until it is opened with `?sync=off`).
 * Otherwise no request is made at all, so a browser without a running server
 * doesn't log a refused connection on every load.
 */
export function syncApiUrl(
  envUrl: string | undefined,
  search: string,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): string | null {
  if (envUrl) return envUrl;
  const sync = new URLSearchParams(search).get('sync');
  try {
    if (sync === 'off' || sync === '0') storage?.removeItem(SYNC_FLAG_KEY);
    else if (sync !== null) storage?.setItem(SYNC_FLAG_KEY, '1');
    return storage?.getItem(SYNC_FLAG_KEY) === '1' ? DEFAULT_API_URL : null;
  } catch {
    // Storage blocked (private mode): honour the address for this load only.
    return sync !== null && sync !== 'off' && sync !== '0' ? DEFAULT_API_URL : null;
  }
}

/** Returns the repository the browser should use: the server when asked for and reachable, else browser storage. */
export function createRepository(): Repository {
  const apiUrl = syncApiUrl(
    process.env.EXPO_PUBLIC_API_URL,
    typeof window !== 'undefined' ? window.location.search : '',
    typeof localStorage !== 'undefined' ? localStorage : null,
  );
  return createWebRepository({ apiUrl });
}
