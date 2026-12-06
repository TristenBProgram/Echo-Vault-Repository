/**
 * REMOTE REPOSITORY (Data & Platform adapter layer).
 *
 * Implements the granular `Repository` interface over the EchoVault REST
 * backend in `services/` (API gateway, default http://localhost:4000/api/v1).
 * Each store write maps onto one REST call (plus an audio upload for songs
 * whose audio still lives only in this browser). See `services/README.md`
 * for the full API contract.
 *
 * - Ids are client-chosen and URL-encoded in paths (`encodeURIComponent`).
 * - The server stores a track's `uri` as a path (`/api/v1/tracks/<id>/audio`);
 *   `load()` turns it into an absolute URL the player can stream (with Range).
 * - Every non-2xx response rejects with a clear error, so RepositoryProvider
 *   can show "Changes not saved". DELETE of something already gone (404) counts
 *   as success, which keeps deletes idempotent.
 * - Writes run one at a time, in order (like the local repository), so a slow
 *   audio upload can never be overtaken by a later change to the same song.
 *
 * This is a plain `.ts` file (not `.web.ts`) so Jest can import it. Only the
 * web build uses it, through `repository.web.ts`.
 */
import { normalizePreferences, type RecommendationPreferences } from '../lib/recommendations';
import { getAudio, isWebAudioId } from '../lib/webAudioStore';
import type { Playlist, Track } from '../types';
import type { LibrarySnapshot, Repository } from './repository';

/** Things the remote repository needs from the outside world (injectable for tests). */
export type RemoteRepositoryDeps = {
  /** The fetch implementation (defaults to the global `fetch`). */
  fetch?: typeof fetch;
  /**
   * Reads the audio of a song that only exists in this browser, or null if it
   * is gone. Defaults to IndexedDB (`webAudioStore`) for `webaudio:` ids, then
   * to the track's `blob:` URL.
   */
  readAudio?: (track: Track) => Promise<Blob | null>;
};

/** Thrown for any failed backend call; `status` is the HTTP status (0 = network error). */
export class RemoteRepositoryError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'RemoteRepositoryError';
  }
}

/** True when a song's audio is still only in this browser and must be uploaded. */
export function needsUpload(track: Track): boolean {
  return track.uri.startsWith('blob:') || (isWebAudioId(track.id) && !/^https?:/.test(track.uri));
}

/** Default audio reader: IndexedDB copy first, then the in-memory blob: URL. */
async function defaultReadAudio(track: Track): Promise<Blob | null> {
  const saved = isWebAudioId(track.id) ? await getAudio(track.id) : null;
  if (saved) return saved;
  if (!track.uri.startsWith('blob:')) return null;
  const response = await fetch(track.uri);
  return response.ok ? response.blob() : null;
}

/** Resolves `baseUrl` to an absolute URL (relative bases resolve against the page). */
function absoluteBase(baseUrl: string): URL {
  const page = typeof globalThis.location?.href === 'string' ? globalThis.location.href : undefined;
  const url = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`, page);
  return url;
}

/** Creates a repository that stores everything on the EchoVault backend at `baseUrl`. */
export function createRemoteRepository(baseUrl: string, deps: RemoteRepositoryDeps = {}): Repository {
  const doFetch = deps.fetch ?? ((input, init) => fetch(input, init));
  const readAudio = deps.readAudio ?? defaultReadAudio;
  const base = absoluteBase(baseUrl);
  // Tracks whose audio was uploaded during this session (their in-memory uri
  // is still the local blob: URL, so `needsUpload` alone can't tell).
  const uploaded = new Set<string>();
  // The write currently running (or null when idle); new writes queue behind it.
  let pending: Promise<void> | null = null;

  /** Absolute URL of an API path such as `tracks/a%20b` (no leading slash). */
  const url = (path: string) => new URL(path, base).href;
  const enc = encodeURIComponent;

  /** Sends one request; rejects with a RemoteRepositoryError on network errors or non-2xx. */
  async function request(method: string, path: string, init: { json?: unknown; body?: Blob; contentType?: string; allow404?: boolean } = {}): Promise<Response> {
    const headers: Record<string, string> = {};
    let body: BodyInit | undefined;
    if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.json);
    } else if (init.body) {
      headers['Content-Type'] = init.contentType ?? 'application/octet-stream';
      body = init.body;
    }
    let response: Response;
    try {
      response = await doFetch(url(path), { method, headers, body });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new RemoteRepositoryError(`EchoVault server unreachable (${method} /${path}): ${reason}`, 0);
    }
    if (response.ok || (init.allow404 && response.status === 404)) return response;
    let detail = response.statusText;
    try {
      const parsed = await response.json() as { error?: { message?: string } };
      if (parsed?.error?.message) detail = parsed.error.message;
    } catch {
      // Not JSON; keep the status text.
    }
    throw new RemoteRepositoryError(`EchoVault server rejected ${method} /${path}: ${response.status} ${detail}`.trim(), response.status);
  }

  /** GET a JSON document. */
  async function getJson<T>(path: string): Promise<T> {
    return (await request('GET', path)).json() as Promise<T>;
  }

  /** Runs writes one at a time, in call order; a failed write doesn't block the next. */
  function enqueue(write: () => Promise<void>): Promise<void> {
    const run = pending ? pending.catch(() => {}).then(write) : write();
    pending = run;
    const clear = () => {
      if (pending === run) pending = null;
    };
    run.then(clear, clear);
    return run;
  }

  /** Server track -> app track: the audio path becomes an absolute streaming URL. */
  const toAppTrack = (track: Track): Track => ({
    ...track,
    uri: track.uri.startsWith('/') ? new URL(track.uri, base).href : track.uri,
  });

  /** Track metadata for PUT. `uri` is left out for browser/server audio (the server then points it at its own audio). */
  function toServerTrack(track: Track): Partial<Track> {
    const { uri, ...rest } = track;
    const serverOwned = uri.startsWith('blob:') || uri.startsWith(base.origin) || uri.startsWith('/');
    return serverOwned || isWebAudioId(track.id) ? rest : { ...rest, uri };
  }

  /** PUT /tracks/:id/audio - uploads a browser-only song's audio. */
  async function uploadAudio(track: Track): Promise<void> {
    const audio = await readAudio(track);
    if (!audio || audio.size === 0) {
      throw new RemoteRepositoryError(`The audio for "${track.title}" is no longer available in this browser, so it could not be uploaded.`, 0);
    }
    const contentType = /^audio\//.test(audio.type) ? audio.type : 'application/octet-stream';
    await request('PUT', `tracks/${enc(track.id)}/audio`, { body: audio, contentType });
    uploaded.add(track.id);
  }

  return {
    /**
     * GET /tracks, GET /recents, GET /playlists and GET /recommendations/preferences,
     * in parallel. Always resolves to a snapshot (the server is the source of truth).
     */
    async load(): Promise<LibrarySnapshot> {
      const [tracks, recentIds, playlists, preferences] = await Promise.all([
        getJson<Track[]>('tracks'),
        getJson<string[]>('recents'),
        getJson<Playlist[]>('playlists'),
        getJson<RecommendationPreferences>('recommendations/preferences'),
      ]);
      return {
        tracks: tracks.map(toAppTrack),
        recentIds,
        playlists,
        preferences: normalizePreferences(preferences),
      };
    },

    /**
     * PUT /tracks/:id for each track, then PUT /tracks/:id/audio for songs
     * whose audio is still only in this browser (webaudio: ids / blob: URIs).
     * If an upload fails, the just-created track is removed again
     * (DELETE /tracks/:id) so the server never lists a song it can't play;
     * the next save of that song retries.
     */
    saveTracks(tracks) {
      return enqueue(async () => {
        for (const track of tracks) {
          await request('PUT', `tracks/${enc(track.id)}`, { json: toServerTrack(track) });
          if (!needsUpload(track) || uploaded.has(track.id)) continue;
          try {
            await uploadAudio(track);
          } catch (error) {
            await request('DELETE', `tracks/${enc(track.id)}`, { allow404: true }).catch(() => {});
            throw error;
          }
        }
      });
    },

    /** DELETE /tracks/:id - the server also deletes the audio and the recents entry (404 = already gone). */
    deleteTrack(id) {
      return enqueue(async () => {
        await request('DELETE', `tracks/${enc(id)}`, { allow404: true });
        uploaded.delete(id);
      });
    },

    /** POST /tracks/:id/plays - the server applies the addRecent rule. */
    recordPlay(trackId) {
      return enqueue(async () => {
        await request('POST', `tracks/${enc(trackId)}/plays`);
      });
    },

    /** PUT /playlists/:id - full playlist upsert. */
    savePlaylist(playlist) {
      return enqueue(async () => {
        await request('PUT', `playlists/${enc(playlist.id)}`, { json: playlist });
      });
    },

    /** DELETE /playlists/:id (404 = already gone). */
    deletePlaylist(id) {
      return enqueue(async () => {
        await request('DELETE', `playlists/${enc(id)}`, { allow404: true });
      });
    },

    /** PUT /recommendations/preferences - replaces likes and hides. */
    savePreferences(preferences) {
      return enqueue(async () => {
        await request('PUT', 'recommendations/preferences', { json: preferences });
      });
    },
  };
}
