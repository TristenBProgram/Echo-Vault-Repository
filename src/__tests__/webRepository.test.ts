/**
 * Tests how the web repository chooses where to store the library: a healthy
 * EchoVault backend -> server mode (remote repository) for the whole session;
 * no answer, an error, "degraded", or a timeout -> browser mode (local repository).
 */
import type { Repository } from '../adapters/repository';
import { createWebRepository, isServerHealthy } from '../adapters/repository.web';

jest.mock('../adapters/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
// The real local repository reads lib/storage; these tests inject fakes instead.
jest.mock('../adapters/localRepository', () => ({ createLocalRepository: jest.fn() }));

const API = 'http://example.test/api/v1';

/** A Repository whose methods are spies; load() resolves to `name` in the tracks list. */
function fakeRepo(name: string): jest.Mocked<Repository> {
  return {
    load: jest.fn().mockResolvedValue({ tracks: [name], recentIds: [], playlists: [], preferences: { likedIds: [], hiddenIds: [] } }),
    saveTracks: jest.fn().mockResolvedValue(undefined),
    deleteTrack: jest.fn().mockResolvedValue(undefined),
    recordPlay: jest.fn().mockResolvedValue(undefined),
    savePlaylist: jest.fn().mockResolvedValue(undefined),
    deletePlaylist: jest.fn().mockResolvedValue(undefined),
    savePreferences: jest.fn().mockResolvedValue(undefined),
  } as unknown as jest.Mocked<Repository>;
}

const health = (status: number, body: unknown) =>
  jest.fn(async () => ({ ok: status === 200, status, json: async () => body })) as unknown as typeof fetch;

function setup(fetch: typeof globalThis.fetch, timeoutMs?: number) {
  const remote = fakeRepo('server');
  const local = fakeRepo('browser');
  const createRemote = jest.fn(() => remote);
  const repo = createWebRepository({ apiUrl: API, fetch, timeoutMs, createRemote, createLocal: () => local });
  return { repo, remote, local, createRemote };
}

test('a healthy backend selects server mode for the whole session', async () => {
  const fetch = health(200, { status: 'ok', services: {} });
  const { repo, remote, local, createRemote } = setup(fetch);
  expect(repo.storageMode?.()).toBeNull();

  await expect(repo.load()).resolves.toMatchObject({ tracks: ['server'] });
  expect(repo.storageMode?.()).toBe('server');
  expect(fetch).toHaveBeenCalledWith(`${API}/health`, expect.objectContaining({ signal: expect.anything() }));
  expect(createRemote).toHaveBeenCalledWith(API);

  await repo.recordPlay('a');
  expect(remote.recordPlay).toHaveBeenCalledWith('a');
  expect(local.recordPlay).not.toHaveBeenCalled();

  // A second load doesn't re-check or switch.
  await repo.load();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([
  ['the request fails', (jest.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch)],
  ['the gateway answers 500', health(500, {})],
  ['a service is down (degraded)', health(200, { status: 'degraded' })],
])('falls back to browser storage when %s', async (_label, fetch) => {
  const { repo, local, remote } = setup(fetch);
  await expect(repo.load()).resolves.toMatchObject({ tracks: ['browser'] });
  expect(repo.storageMode?.()).toBe('browser');
  await repo.deletePlaylist('p');
  expect(local.deletePlaylist).toHaveBeenCalledWith('p');
  expect(remote.deletePlaylist).not.toHaveBeenCalled();
});

test('falls back to browser storage when the health check times out', async () => {
  // Never answers, but honours the abort signal like real fetch.
  const hanging = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
  })) as unknown as typeof fetch;
  const { repo } = setup(hanging, 20);
  await expect(repo.load()).resolves.toMatchObject({ tracks: ['browser'] });
  expect(repo.storageMode?.()).toBe('browser');
});

test('isServerHealthy trims trailing slashes from the API URL', async () => {
  const fetch = health(200, { status: 'ok' });
  await expect(isServerHealthy(`${API}/`, 100, fetch)).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledWith(`${API}/health`, expect.anything());
});

test('writes before load are rejected as a programming error', () => {
  const { repo } = setup(health(200, { status: 'ok' }));
  expect(() => repo.saveTracks([])).toThrow('before load');
});
