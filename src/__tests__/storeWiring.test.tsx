/**
 * Tests the event wiring between the State-layer stores: stores never call
 * each other, so these check that news on the bus reaches the right store and
 * ends up as the right granular repository write. The repository is an
 * in-memory fake; the audio engine and device scanner are mocked.
 */
import React, { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';
import { LibraryProvider, useLibrary } from '../context/LibraryContext';
import { PlayerProvider, usePlayer } from '../context/PlayerContext';
import type { LibrarySnapshot, Repository } from '../adapters/repository';
import { bus } from '../events/bus';
import { showAlert } from '../lib/dialog';
import { makeTrack } from '../lib/testUtils';
import type { Playlist, Track } from '../types';

jest.mock('../lib/scanner', () => ({
  scanDevice: jest.fn(), importFromFiles: jest.fn(), deleteImportedFile: jest.fn(),
}));
jest.mock('../lib/dialog', () => ({ showAlert: jest.fn() }));
jest.mock('../adapters/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  logBusEvents: jest.fn(),
}));

// A silent audio engine: stable object, idle status.
const mockEngine = {
  load: jest.fn().mockResolvedValue(undefined),
  play: jest.fn(), pause: jest.fn(), seekTo: jest.fn(),
  setVolume: jest.fn(), setMuted: jest.fn(),
  configureSession: jest.fn().mockResolvedValue(true),
};
const mockStatus = { playing: false, isBuffering: false, currentTime: 0, duration: 0, didJustFinish: false, error: null };
jest.mock('../adapters/audioEngine', () => ({
  useAudioEngine: () => ({ engine: mockEngine, status: mockStatus }),
}));

/** An in-memory Repository whose methods are spies. */
function fakeRepository(saved: LibrarySnapshot | null): jest.Mocked<Repository> {
  return {
    load: jest.fn().mockResolvedValue(saved),
    saveTracks: jest.fn().mockResolvedValue(undefined),
    deleteTrack: jest.fn().mockResolvedValue(undefined),
    recordPlay: jest.fn().mockResolvedValue(undefined),
    savePlaylist: jest.fn().mockResolvedValue(undefined),
    deletePlaylist: jest.fn().mockResolvedValue(undefined),
    savePreferences: jest.fn().mockResolvedValue(undefined),
  };
}

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });

describe('store wiring over the event bus', () => {
  let root: ReturnType<typeof createRoot>;
  let library: ReturnType<typeof useLibrary>;
  let player: ReturnType<typeof usePlayer>;
  let tracks: Track[];
  let repo: jest.Mocked<Repository>;

  function Probe() {
    library = useLibrary();
    player = usePlayer();
    return null;
  }

  const study = (): Playlist => ({
    id: 'p1', name: 'Study', category: 'Study', trackIds: ['a', 'b'], createdAt: 1, updatedAt: 1,
  });
  const gym = (): Playlist => ({
    id: 'p2', name: 'Gym', category: 'Workout', trackIds: ['b'], createdAt: 1, updatedAt: 1,
  });

  async function mount(saved: Partial<LibrarySnapshot> | null = {}) {
    repo = fakeRepository(saved && {
      tracks, recentIds: [], playlists: [], preferences: { likedIds: [], hiddenIds: [] }, ...saved,
    });
    await act(async () => {
      root.render(<LibraryProvider repository={repo}><PlayerProvider><Probe /></PlayerProvider></LibraryProvider>);
    });
    expect(library.ready).toBe(true);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios'); // no automatic Android rescan
    root = createRoot();
    tracks = [
      makeTrack({ id: 'a', title: 'A', artist: 'Alpha' }),
      makeTrack({ id: 'b', title: 'B', artist: 'Beta', duration: 0, source: 'imported' }),
    ];
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    jest.restoreAllMocks();
  });

  test('loading the snapshot writes nothing back', async () => {
    await mount({ playlists: [study()], recentIds: ['a'] });
    expect(library.tracks).toEqual(tracks);
    expect(library.playlists).toEqual([study()]);
    expect(library.recentlyPlayed).toEqual([tracks[0]]);
    for (const write of ['saveTracks', 'deleteTrack', 'recordPlay', 'savePlaylist', 'deletePlaylist', 'savePreferences'] as const) {
      expect(repo[write]).not.toHaveBeenCalled();
    }
  });

  test('emitting track.played updates recents and records the play', async () => {
    await mount();
    await act(async () => bus.emit('track.played', { trackId: 'b' }));
    expect(library.recentlyPlayed).toEqual([tracks[1]]);
    expect(repo.recordPlay).toHaveBeenCalledWith('b');
  });

  test('the player announces plays on the bus instead of calling the library', async () => {
    await mount();
    const heard = jest.fn();
    const off = bus.on('track.played', heard);
    await act(async () => player.playTracks(tracks, 1));
    off();
    expect(heard).toHaveBeenCalledWith({ trackId: 'b' });
    expect(mockEngine.load).toHaveBeenCalledWith(
      { uri: 'b', title: 'B', artist: 'Beta' }, { volume: 1, muted: false },
    );
    expect(mockEngine.play).toHaveBeenCalled();
    expect(library.recentlyPlayed).toEqual([tracks[1]]);
  });

  test('a refused playback start is reported as playback.error', async () => {
    await mount();
    mockEngine.play.mockImplementationOnce(() => { throw new Error('session refused'); });
    const heard = jest.fn();
    const off = bus.on('playback.error', heard);
    await act(async () => player.playTracks(tracks, 0));
    off();
    expect(heard).toHaveBeenCalledWith({ trackId: 'a', message: 'session refused' });
    expect(player.error).toMatch(/wouldn’t let audio start/);
  });

  test('track.durationLearned stores the real length as one track upsert', async () => {
    await mount();
    await act(async () => bus.emit('track.durationLearned', { trackId: 'b', seconds: 187 }));
    expect(library.tracks[1].duration).toBe(187);
    expect(repo.saveTracks).toHaveBeenCalledWith([{ ...tracks[1], duration: 187 }]);
  });

  test('removing a song removes it from every playlist, recents and feedback', async () => {
    await mount({
      playlists: [study(), gym(), { ...study(), id: 'p3', trackIds: ['a'] }],
      recentIds: ['b', 'a'],
      preferences: { likedIds: ['b'], hiddenIds: [] },
    });
    const heard = jest.fn();
    const off = bus.on('track.removed', heard);
    await act(async () => library.removeTrack('b'));
    off();

    expect(heard).toHaveBeenCalledWith({ trackId: 'b' });
    expect(library.playlists.map(p => p.trackIds)).toEqual([['a'], [], ['a']]);
    expect(library.recentlyPlayed).toEqual([tracks[0]]);
    expect(library.recommendationPreferences).toEqual({ likedIds: [], hiddenIds: [] });
    expect(repo.deleteTrack).toHaveBeenCalledWith('b');
    // Only the playlists that held the song are saved.
    expect(repo.savePlaylist.mock.calls.map(([p]) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(repo.savePreferences).toHaveBeenCalledWith({ likedIds: [], hiddenIds: [] });
  });

  test('playlist actions emit playlist.changed and save one playlist at a time', async () => {
    await mount();
    const changes: string[] = [];
    const off = bus.on('playlist.changed', ({ change }) => changes.push(change));

    await act(async () => library.createNewPlaylist('Road', 'Driving'));
    const id = library.playlists[0].id;
    await act(async () => library.addTrackToPlaylist(id, 'a'));
    await act(async () => library.addTrackToPlaylist(id, 'not-in-library'));
    await act(async () => library.renameExistingPlaylist(id, 'Road Trip'));
    await act(async () => library.deletePlaylist(id));
    off();

    expect(changes).toEqual(['created', 'tracks', 'renamed', 'deleted']);
    expect(repo.savePlaylist.mock.calls.map(([p]) => [p.name, p.trackIds])).toEqual([
      ['Road', []], ['Road', ['a']], ['Road Trip', ['a']],
    ]);
    expect(repo.deletePlaylist).toHaveBeenCalledWith(id);
    expect(library.getTracksForPlaylist(id)).toEqual([]);
  });

  test('imports are saved as new tracks and reach recommendations', async () => {
    await mount();
    const added = makeTrack({ id: 'c', artist: 'Gamma', addedAt: 99 });
    await act(async () => library.addImportedTracks([added]));
    expect(repo.saveTracks).toHaveBeenCalledWith([added]);
    expect(library.recommendations[0].track).toEqual(added);
  });

  test('a failed save shows "Changes not saved" once until a save succeeds', async () => {
    await mount();
    repo.recordPlay.mockRejectedValue(new Error('disk full'));
    await act(async () => library.markPlayed('a'));
    await act(async () => library.markPlayed('b'));
    expect(jest.mocked(showAlert).mock.calls.filter(([title]) => title === 'Changes not saved')).toHaveLength(1);

    repo.recordPlay.mockResolvedValue(undefined);
    await act(async () => library.markPlayed('a'));
    repo.recordPlay.mockRejectedValue(new Error('disk full'));
    await act(async () => library.markPlayed('b'));
    expect(jest.mocked(showAlert).mock.calls.filter(([title]) => title === 'Changes not saved')).toHaveLength(2);
  });

  test('a failed load shows "Library unavailable" and nothing is written that session', async () => {
    repo = fakeRepository(null);
    repo.load.mockRejectedValue(new Error('corrupt'));
    await act(async () => {
      root.render(<LibraryProvider repository={repo}><PlayerProvider><Probe /></PlayerProvider></LibraryProvider>);
    });
    expect(library.ready).toBe(true);
    expect(showAlert).toHaveBeenCalledWith('Library unavailable', expect.any(String));

    await act(async () => library.addImportedTracks([makeTrack({ id: 'z' })]));
    await act(async () => library.markPlayed('z'));
    expect(library.tracks.map(t => t.id)).toEqual(['z']);
    expect(repo.saveTracks).not.toHaveBeenCalled();
    expect(repo.recordPlay).not.toHaveBeenCalled();
  });

  test('a fresh install (nothing saved) starts empty and saves the first change', async () => {
    tracks = [];
    await mount(null);
    expect(library.tracks).toEqual([]);
    const added = makeTrack({ id: 'n' });
    await act(async () => library.addImportedTracks([added]));
    expect(repo.saveTracks).toHaveBeenCalledWith([added]);
  });
});
