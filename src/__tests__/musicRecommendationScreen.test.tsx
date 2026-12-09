import React, { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';
import MusicRecommendation from '../components/musicRecommendation';
import { LibraryProvider, useLibrary } from '../context/LibraryContext';
import { PlayerProvider, usePlayer } from '../context/PlayerContext';
import type { Repository } from '../adapters/repository';
import { makeTrack } from '../lib/testUtils';

const mockNavigate = jest.fn();
let mockWide = true;
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }));
jest.mock('../lib/useWideWeb', () => ({ useWideWeb: () => mockWide }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../components/Artwork', () => ({ Artwork: () => null }));
jest.mock('../components/MiniPlayer', () => ({ MiniPlayer: () => null }));
jest.mock('../components/WideShell', () => ({ WideShell: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../components/PageHero', () => ({
  PageHero: ({ children }: { children: React.ReactNode }) => children,
  heroStyles: {},
}));
jest.mock('../lib/scanner', () => ({
  scanDevice: jest.fn(), importFromFiles: jest.fn(), deleteImportedFile: jest.fn(),
}));
jest.mock('../adapters/audioEngine', () => ({
  useAudioEngine: () => ({ engine: mockEngine, status: mockStatus }),
}));
const mockEngine = {
  load: jest.fn().mockResolvedValue(undefined), play: jest.fn(), pause: jest.fn(),
  seekTo: jest.fn(), setVolume: jest.fn(), setMuted: jest.fn(),
  configureSession: jest.fn().mockResolvedValue(true),
};
const mockStatus = { playing: false, isBuffering: false, currentTime: 0, duration: 0, didJustFinish: false, error: null };

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });

describe.each([true, false])('recommendations integration (wide: %s)', wide => {
  let root: ReturnType<typeof createRoot>;
  let library: ReturnType<typeof useLibrary>;
  let player: ReturnType<typeof usePlayer>;
  let repo: jest.Mocked<Repository>;
  const tracks = [makeTrack({ id: 'a', title: 'A', artist: 'Alpha' }), makeTrack({ id: 'b', title: 'B', artist: 'Beta' })];

  function Probe() {
    library = useLibrary();
    player = usePlayer();
    return null;
  }

  // Query host nodes so the actual screen handlers and shared stores run.
  function button(label: string) {
    const matches = root.container.queryAll(node =>
      node.props.accessibilityRole === 'button' &&
      (node.props.accessibilityLabel === label || JSON.stringify(node.toJSON()).includes(`"${label}"`)),
    );
    expect(matches).toHaveLength(1);
    return matches[0];
  }
  async function press(label: string) {
    await act(async () => button(label).props.onClick());
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'web');
    mockWide = wide;
    repo = {
      load: jest.fn().mockResolvedValue({ tracks, recentIds: [], playlists: [], preferences: { likedIds: [], hiddenIds: [] } }),
      saveTracks: jest.fn().mockResolvedValue(undefined), deleteTrack: jest.fn().mockResolvedValue(undefined),
      recordPlay: jest.fn().mockResolvedValue(undefined), savePlaylist: jest.fn().mockResolvedValue(undefined),
      deletePlaylist: jest.fn().mockResolvedValue(undefined), savePreferences: jest.fn().mockResolvedValue(undefined),
    };
    root = createRoot();
    await act(async () => {
      root.render(<LibraryProvider repository={repo}><PlayerProvider><Probe /><MusicRecommendation /></PlayerProvider></LibraryProvider>);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    jest.restoreAllMocks();
  });

  test('plays through the shared player and updates library history', async () => {
    const mix = library.recommendations.map(item => item.track);
    await press('Play recommended mix');
    expect(player.queue).toEqual(mix);
    expect(player.current).toEqual(mix[0]);
    expect(library.recentlyPlayed[0]).toEqual(mix[0]);
    expect(repo.recordPlay).toHaveBeenCalledWith(mix[0].id);
  });

  test('saves the displayed mix into shared playlists with unique names', async () => {
    const ids = library.recommendations.map(item => item.track.id);
    await press('Save as playlist');
    await press('Save as playlist');
    expect(library.playlists.map(p => [p.name, p.trackIds])).toEqual([
      ['For you mix', ids], ['For you mix (2)', ids],
    ]);
    expect(repo.savePlaylist).toHaveBeenCalledTimes(2);
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/library', params: { tab: 'playlists' } });
  });

  test('feedback updates recommendations without removing library or playlist songs', async () => {
    await press('Save as playlist');
    await press('Like A');
    await press('Liked songs');
    expect(library.getRecommendations({ mode: 'liked' }).map(item => item.track.id)).toEqual(['a']);
    await press('Hide A from recommendations');
    expect(library.getRecommendations({ mode: 'liked' })).toEqual([]);
    expect(library.tracks).toEqual(tracks);
    expect(library.playlists[0].trackIds).toContain('a');
    await press(wide ? 'Hidden (1)' : 'Hidden songs (1)');
    await press('Restore A to recommendations');
    expect(library.recommendationPreferences.hiddenIds).toEqual([]);
  });

  test('feature links navigate within the app', async () => {
    await press('Library');
    await press('QuickTransfer');
    expect(mockNavigate.mock.calls).toEqual([['/library'], ['/quick-transfer']]);
  });
});
