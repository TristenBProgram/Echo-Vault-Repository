/**
 * Tests the local repository (Data adapter layer): each granular operation,
 * that every change persists the whole snapshot through lib/storage, the
 * recordPlay rule (newest first, distinct, max 20), and write ordering.
 */
import { createLocalRepository } from '../adapters/localRepository';
import { createRepository } from '../adapters/repository';
import { loadSavedState, saveState, type SavedState } from '../lib/storage';
import { makeTrack } from '../lib/testUtils';
import type { Playlist } from '../types';

jest.mock('../lib/storage', () => ({ loadSavedState: jest.fn(), saveState: jest.fn() }));

const playlist = (overrides: Partial<Playlist> = {}): Playlist => ({
  id: 'p1', name: 'Study', category: 'Study', trackIds: [], createdAt: 1, updatedAt: 1, ...overrides,
});

/** The state passed to the most recent saveState call. */
const lastSaved = (): SavedState => jest.mocked(saveState).mock.lastCall![0];

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(saveState).mockResolvedValue(undefined);
  jest.mocked(loadSavedState).mockResolvedValue(null);
});

test('createRepository returns a working repository', async () => {
  const repo = createRepository();
  await expect(repo.load()).resolves.toBeNull();
});

test('load returns null when nothing is saved and maps saved state to a snapshot', async () => {
  const repo = createLocalRepository();
  await expect(repo.load()).resolves.toBeNull();

  const tracks = [makeTrack({ id: 'a' })];
  jest.mocked(loadSavedState).mockResolvedValue({
    tracks, recentIds: ['a'], playlists: [playlist()],
    // Malformed feedback from an old file is cleaned up.
    recommendationPreferences: { likedIds: ['a', 'a', 7], hiddenIds: [] } as never,
  });
  await expect(repo.load()).resolves.toEqual({
    tracks, recentIds: ['a'], playlists: [playlist()], preferences: { likedIds: ['a'], hiddenIds: [] },
  });
});

test('load failures reject so the app can warn instead of overwriting', async () => {
  jest.mocked(loadSavedState).mockRejectedValue(new Error('corrupt'));
  await expect(createLocalRepository().load()).rejects.toThrow('corrupt');
});

test('saveTracks upserts by id and persists the whole snapshot', async () => {
  const repo = createLocalRepository();
  const a = makeTrack({ id: 'a', title: 'A' });
  const b = makeTrack({ id: 'b', title: 'B' });
  jest.mocked(loadSavedState).mockResolvedValue({ tracks: [a, b], recentIds: ['b'], playlists: [] });
  await repo.load();

  const renamed = { ...a, duration: 321 };
  const c = makeTrack({ id: 'c' });
  await repo.saveTracks([renamed, c]);

  expect(lastSaved()).toEqual({
    tracks: [renamed, b, c],
    recentIds: ['b'],
    playlists: [],
    recommendationPreferences: { likedIds: [], hiddenIds: [] },
  });
});

test('deleteTrack removes the track and its play history', async () => {
  const repo = createLocalRepository();
  await repo.saveTracks([makeTrack({ id: 'a' }), makeTrack({ id: 'b' })]);
  await repo.recordPlay('a');
  await repo.recordPlay('b');
  await repo.deleteTrack('a');
  expect(lastSaved().tracks.map(t => t.id)).toEqual(['b']);
  expect(lastSaved().recentIds).toEqual(['b']);
});

test('recordPlay keeps plays newest first, distinct, and at most 20', async () => {
  const repo = createLocalRepository();
  for (let i = 0; i < 25; i++) await repo.recordPlay(`t${i}`);
  await repo.recordPlay('t10');

  const recents = lastSaved().recentIds;
  expect(recents).toHaveLength(20);
  expect(recents[0]).toBe('t10');
  expect(recents.slice(1, 4)).toEqual(['t24', 't23', 't22']);
  expect(new Set(recents).size).toBe(20);
  expect(recents).not.toContain('t4');
});

test('playlists are upserted and deleted by id', async () => {
  const repo = createLocalRepository();
  await repo.savePlaylist(playlist());
  await repo.savePlaylist(playlist({ id: 'p2', name: 'Gym' }));
  await repo.savePlaylist(playlist({ name: 'Focus', trackIds: ['a'] }));
  expect(lastSaved().playlists).toEqual([playlist({ name: 'Focus', trackIds: ['a'] }), playlist({ id: 'p2', name: 'Gym' })]);

  await repo.deletePlaylist('p1');
  expect(lastSaved().playlists.map(p => p.id)).toEqual(['p2']);
});

test('savePreferences replaces the feedback', async () => {
  const repo = createLocalRepository();
  await repo.savePreferences({ likedIds: ['a'], hiddenIds: ['b'] });
  expect(lastSaved().recommendationPreferences).toEqual({ likedIds: ['a'], hiddenIds: ['b'] });
});

test('writes run one at a time in order, and a failed write still rejects', async () => {
  const repo = createLocalRepository();
  let finishFirst!: () => void;
  jest.mocked(saveState)
    .mockImplementationOnce(() => new Promise<void>(resolve => { finishFirst = resolve; }))
    .mockRejectedValueOnce(new Error('disk full'))
    .mockResolvedValue(undefined);

  const first = repo.recordPlay('a');
  const second = repo.recordPlay('b');
  const third = repo.recordPlay('c');
  // The second write waits for the first one to finish.
  expect(saveState).toHaveBeenCalledTimes(1);

  finishFirst();
  await first;
  await expect(second).rejects.toThrow('disk full');
  await third;

  const saved = jest.mocked(saveState).mock.calls.map(call => call[0].recentIds);
  expect(saved).toEqual([['a'], ['b', 'a'], ['c', 'b', 'a']]);
});
