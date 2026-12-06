/**
 * Tests the remote (REST) repository used by the web app when the EchoVault
 * backend is reachable: load mapping (incl. absolute audio URLs), the method,
 * URL and body of every write, audio upload for browser-only songs, error
 * rejection, and that DELETE tolerates 404.
 */
import { createRemoteRepository, needsUpload } from '../adapters/remoteRepository';
import { makeTrack } from '../lib/testUtils';
import type { Playlist, Track } from '../types';

const API = 'http://localhost:4000/api/v1';

type Call = { url: string; method: string; body: unknown; headers: Record<string, string> };

/** A minimal fetch Response. */
const reply = (status: number, json?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: `status ${status}`,
  json: async () => {
    if (json === undefined) throw new SyntaxError('no body');
    return json;
  },
}) as unknown as Response;

/** A fake fetch that records calls and answers with `respond` (default 200 {}). */
function fakeFetch(respond: (call: Call) => Response = () => reply(200, {})) {
  const calls: Call[] = [];
  const fn = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = init?.body;
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof raw === 'string' ? JSON.parse(raw) : raw,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    return respond(call);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const playlist: Playlist = { id: 'p 1', name: 'Study', category: 'Study', trackIds: ['a'], createdAt: 1, updatedAt: 2 };
const audio = { size: 4, type: 'audio/wav' } as Blob;

test('load reads everything in parallel and makes audio URLs absolute', async () => {
  const serverTrack = makeTrack({ id: 'webaudio:k1', uri: '/api/v1/tracks/webaudio%3Ak1/audio', source: 'imported' });
  const { fetch, calls } = fakeFetch(call => {
    if (call.url.endsWith('/tracks')) return reply(200, [serverTrack]);
    if (call.url.endsWith('/recents')) return reply(200, ['webaudio:k1']);
    if (call.url.endsWith('/playlists')) return reply(200, [playlist]);
    return reply(200, { likedIds: ['webaudio:k1', 'webaudio:k1'], hiddenIds: [] });
  });
  const repo = createRemoteRepository(API, { fetch });
  const snapshot = await repo.load();

  expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
    `GET ${API}/tracks`, `GET ${API}/recents`, `GET ${API}/playlists`, `GET ${API}/recommendations/preferences`,
  ]);
  expect(snapshot).toEqual({
    tracks: [{ ...serverTrack, uri: 'http://localhost:4000/api/v1/tracks/webaudio%3Ak1/audio' }],
    recentIds: ['webaudio:k1'],
    playlists: [playlist],
    preferences: { likedIds: ['webaudio:k1'], hiddenIds: [] },
  });
});

test('a relative-free base with a trailing slash builds the same URLs', async () => {
  const { fetch, calls } = fakeFetch(() => reply(204));
  await createRemoteRepository(`${API}/`, { fetch }).recordPlay('x');
  expect(calls[0].url).toBe(`${API}/tracks/x/plays`);
});

test('saveTracks PUTs metadata without uri and uploads browser-only audio once', async () => {
  const { fetch, calls } = fakeFetch(() => reply(200, {}));
  const readAudio = jest.fn(async () => audio);
  const repo = createRemoteRepository(API, { fetch, readAudio });
  const track = makeTrack({ id: 'webaudio:k 2', uri: 'blob:http://localhost:8765/abc', source: 'imported', title: 'T' });

  await repo.saveTracks([track]);
  const { uri: _uri, ...metadata } = track;
  expect(calls).toEqual([
    { url: `${API}/tracks/webaudio%3Ak%202`, method: 'PUT', body: metadata, headers: { 'Content-Type': 'application/json' } },
    { url: `${API}/tracks/webaudio%3Ak%202/audio`, method: 'PUT', body: audio, headers: { 'Content-Type': 'audio/wav' } },
  ]);
  expect(readAudio).toHaveBeenCalledWith(track);

  // A later metadata change (e.g. the real duration) does not upload again.
  await repo.saveTracks([{ ...track, duration: 99 }]);
  expect(calls).toHaveLength(3);
  expect(calls[2]).toMatchObject({ method: 'PUT', body: { ...metadata, duration: 99 } });
});

test('audio without an audio/* type is uploaded as application/octet-stream', async () => {
  const { fetch, calls } = fakeFetch();
  const repo = createRemoteRepository(API, { fetch, readAudio: async () => ({ size: 3, type: '' } as Blob) });
  await repo.saveTracks([makeTrack({ id: 'webaudio:x', uri: 'blob:x', source: 'imported' })]);
  expect(calls[1].headers).toEqual({ 'Content-Type': 'application/octet-stream' });
});

test('tracks already on the server are not uploaded again', async () => {
  const { fetch, calls } = fakeFetch();
  const readAudio = jest.fn(async () => audio);
  const repo = createRemoteRepository(API, { fetch, readAudio });
  const onServer: Track = makeTrack({ id: 'webaudio:k3', uri: `${API}/tracks/webaudio%3Ak3/audio`, source: 'imported' });
  await repo.saveTracks([onServer]);
  expect(calls).toHaveLength(1);
  expect(calls[0].body).not.toHaveProperty('uri');
  expect(readAudio).not.toHaveBeenCalled();
  expect(needsUpload(onServer)).toBe(false);
});

test('a failed upload rejects and removes the half-created track', async () => {
  const { fetch, calls } = fakeFetch(call => (call.url.endsWith('/audio') ? reply(415, { error: { message: 'Unsupported audio type' } }) : reply(200, {})));
  const repo = createRemoteRepository(API, { fetch, readAudio: async () => audio });
  await expect(repo.saveTracks([makeTrack({ id: 'webaudio:k4', uri: 'blob:x', source: 'imported' })]))
    .rejects.toThrow('415 Unsupported audio type');
  expect(calls.map(c => c.method)).toEqual(['PUT', 'PUT', 'DELETE']);
});

test('missing local audio rejects instead of saving a silent track', async () => {
  const { fetch } = fakeFetch();
  const repo = createRemoteRepository(API, { fetch, readAudio: async () => null });
  await expect(repo.saveTracks([makeTrack({ id: 'webaudio:k5', uri: 'blob:x', source: 'imported' })]))
    .rejects.toThrow('no longer available');
});

test('each write uses the right method, URL and body', async () => {
  const { fetch, calls } = fakeFetch(() => reply(204));
  const repo = createRemoteRepository(API, { fetch });
  await repo.deleteTrack('a/b');
  await repo.recordPlay('a/b');
  await repo.savePlaylist(playlist);
  await repo.deletePlaylist('p 1');
  await repo.savePreferences({ likedIds: ['a'], hiddenIds: ['b'] });
  expect(calls.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
    { method: 'DELETE', url: `${API}/tracks/a%2Fb`, body: undefined },
    { method: 'POST', url: `${API}/tracks/a%2Fb/plays`, body: undefined },
    { method: 'PUT', url: `${API}/playlists/p%201`, body: playlist },
    { method: 'DELETE', url: `${API}/playlists/p%201`, body: undefined },
    { method: 'PUT', url: `${API}/recommendations/preferences`, body: { likedIds: ['a'], hiddenIds: ['b'] } },
  ]);
});

test('DELETE of something already gone (404) succeeds', async () => {
  const { fetch } = fakeFetch(() => reply(404, { error: { code: 'not_found', message: 'gone' } }));
  const repo = createRemoteRepository(API, { fetch });
  await expect(repo.deleteTrack('a')).resolves.toBeUndefined();
  await expect(repo.deletePlaylist('p')).resolves.toBeUndefined();
});

test('non-2xx responses and network errors reject with a clear error', async () => {
  const { fetch } = fakeFetch(() => reply(500, { error: { message: 'Internal server error' } }));
  const repo = createRemoteRepository(API, { fetch });
  await expect(repo.savePlaylist(playlist)).rejects.toThrow('EchoVault server rejected PUT /playlists/p%201: 500 Internal server error');
  await expect(repo.recordPlay('a')).rejects.toMatchObject({ status: 500 });
  await expect(repo.load()).rejects.toThrow('500');

  const offline = createRemoteRepository(API, { fetch: (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch });
  await expect(offline.deleteTrack('a')).rejects.toThrow('EchoVault server unreachable (DELETE /tracks/a): Failed to fetch');
});

test('writes run in order even when an earlier one is slow or fails', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const order: string[] = [];
  const slowFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const label = `${init?.method} ${String(input).slice(API.length)}`;
    if (label === 'PUT /playlists/p%201') await gate;
    order.push(label);
    return label.startsWith('PUT /playlists') ? reply(500, {}) : reply(204);
  }) as unknown as typeof globalThis.fetch;
  const repo = createRemoteRepository(API, { fetch: slowFetch });
  const first = repo.savePlaylist(playlist);
  const second = repo.deletePlaylist('p 1');
  release();
  await expect(first).rejects.toThrow('500');
  await second;
  expect(order).toEqual(['PUT /playlists/p%201', 'DELETE /playlists/p%201']);
});
