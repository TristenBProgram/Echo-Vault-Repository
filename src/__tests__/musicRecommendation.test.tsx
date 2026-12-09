/** Component unit tests: stores, navigation and visual child components are mocked. */
import React, { act } from 'react';
import { createRoot, type TestInstance } from 'test-renderer';
import MusicRecommendation from '../components/musicRecommendation';
import { useLibrary, type LibraryContextValue } from '../context/LibraryContext';
import { usePlayer, type PlayerContextValue } from '../context/PlayerContext';
import { makeTrack } from '../lib/testUtils';

const mockRouter = { navigate: jest.fn(), canGoBack: jest.fn(), back: jest.fn(), replace: jest.fn() };
let mockWide = true;
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('../lib/useWideWeb', () => ({ useWideWeb: () => mockWide }));
jest.mock('../context/LibraryContext', () => ({ useLibrary: jest.fn() }));
jest.mock('../context/PlayerContext', () => ({ usePlayer: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../components/Artwork', () => ({ Artwork: () => null }));
jest.mock('../components/MiniPlayer', () => ({ MiniPlayer: () => null }));
jest.mock('../components/WideShell', () => ({ WideShell: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../components/PageHero', () => ({
  PageHero: ({ children }: { children: React.ReactNode }) => children,
  heroStyles: {},
}));

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });

describe.each([true, false])('MusicRecommendation unit tests (wide: %s)', wide => {
  let root: ReturnType<typeof createRoot>;
  let library: Pick<LibraryContextValue,
    'ready' | 'tracks' | 'recommendationPreferences' | 'getRecommendations' |
    'recommendationFeedback' | 'playlists' | 'importPlaylist' | 'importFiles' |
    'canScan' | 'scanning' | 'scan' | 'notice'>;
  let player: Pick<PlayerContextValue, 'playTracks' | 'current' | 'error' | 'isPlaying'>;
  const tracks = [makeTrack({ id: 'a', title: 'First Light' }), makeTrack({ id: 'b', title: 'Blue Sky' })];
  const picks = tracks.map(track => ({ track, reason: 'Outside your recent rotation' }));

  function buttons(label: string) {
    return root.container.queryAll(node => node.props.accessibilityRole === 'button' &&
      (node.props.accessibilityLabel === label || text(node).includes(label)));
  }
  function text(node: TestInstance = root.container): string {
    return node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
  }
  async function render() {
    // Supply only the store fields consumed by this component and TrackRow.
    jest.mocked(useLibrary).mockReturnValue(library as LibraryContextValue);
    jest.mocked(usePlayer).mockReturnValue(player as PlayerContextValue);
    await act(async () => root.render(<MusicRecommendation />));
  }
  async function press(label: string) {
    const matches = buttons(label);
    expect(matches).toHaveLength(1);
    await act(async () => matches[0].props.onClick());
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockWide = wide;
    mockRouter.canGoBack.mockReturnValue(false);
    root = createRoot();
    library = {
      ready: true, tracks, recommendationPreferences: { likedIds: [], hiddenIds: [] },
      getRecommendations: jest.fn().mockReturnValue(picks), recommendationFeedback: jest.fn(),
      playlists: [], importPlaylist: jest.fn(), importFiles: jest.fn(),
      canScan: true, scanning: false, scan: jest.fn(), notice: null,
    };
    player = { playTracks: jest.fn(), current: null, error: null, isPlaying: false };
  });
  afterEach(async () => { await act(async () => root.unmount()); });

  test('keeps playback and playlist controls unavailable while loading', async () => {
    library.ready = false;
    await render();
    expect(buttons('Play recommended mix')).toHaveLength(0);
    expect(buttons('Save as playlist')).toHaveLength(0);
    expect(buttons('Add from Files')).toHaveLength(0);
  });

  test('offers import and scan actions when the library is empty', async () => {
    library.tracks = [];
    jest.mocked(library.getRecommendations).mockReturnValue([]);
    await render();
    expect(text()).toContain('Add music to your library to get your first recommendations.');
    expect(buttons('Play recommended mix')).toHaveLength(0);
    expect(buttons('Save as playlist')).toHaveLength(0);
    await press('Add from Files');
    await press('Scan music folder');
    expect(library.importFiles).toHaveBeenCalledTimes(1);
    expect(library.scan).toHaveBeenCalledTimes(1);
  });

  test('disables scanning while a scan is already running', async () => {
    library.tracks = [];
    library.scanning = true;
    jest.mocked(library.getRecommendations).mockReturnValue([]);
    await render();
    expect(buttons('Scanning…')[0].props.accessibilityState.disabled).toBe(true);
    await press('Scanning…');
    expect(library.scan).not.toHaveBeenCalled();
  });

  test('does not offer folder scanning on unsupported platforms', async () => {
    library.tracks = [];
    library.canScan = false;
    jest.mocked(library.getRecommendations).mockReturnValue([]);
    await render();
    expect(buttons('Scan music folder')).toHaveLength(0);
    expect(buttons('Add from Files')).toHaveLength(1);
  });

  test.each(['Discover', 'Liked songs'] as const)('selects %s and requests the matching mode', async label => {
    await render();
    await press(label);
    expect(library.getRecommendations).toHaveBeenLastCalledWith({
      mode: label === 'Discover' ? 'discover' : 'liked', variant: 0, previousFirstId: undefined,
    });
    expect(buttons(label)[0].props.accessibilityState.selected).toBe(true);
  });

  test('refreshes the mix using a new variant and the previous first song', async () => {
    await render();
    await press('New mix');
    expect(library.getRecommendations).toHaveBeenLastCalledWith({ mode: 'personal', variant: 1, previousFirstId: 'a' });
    await press('New mix');
    expect(library.getRecommendations).toHaveBeenLastCalledWith({ mode: 'personal', variant: 2, previousFirstId: 'a' });
    expect(player.playTracks).not.toHaveBeenCalled();
  });

  test('does not offer refresh for a single-song mix', async () => {
    jest.mocked(library.getRecommendations).mockReturnValue([picks[0]]);
    await render();
    expect(buttons('New mix')).toHaveLength(0);
    await press('Play recommended mix');
    expect(player.playTracks).toHaveBeenCalledWith([tracks[0]]);
  });

  test('sends unlike feedback for an already liked song without starting playback', async () => {
    library.recommendationPreferences.likedIds = ['a'];
    await render();
    expect(buttons('Unlike First Light')[0].props.accessibilityState.selected).toBe(true);
    await press('Unlike First Light');
    expect(library.recommendationFeedback).toHaveBeenCalledWith('a', 'like');
    expect(player.playTracks).not.toHaveBeenCalled();
  });

  test('shows hidden songs with restore controls and keeps mix actions unavailable', async () => {
    library.recommendationPreferences.hiddenIds = ['a'];
    await render();
    await press(wide ? 'Hidden (1)' : 'Hidden songs (1)');
    expect(text()).toContain('Hidden from recommendations');
    expect(buttons('Save as playlist')).toHaveLength(0);
    expect(buttons('Play recommended mix')).toHaveLength(0);
    await press('Restore First Light to recommendations');
    expect(library.recommendationFeedback).toHaveBeenCalledWith('a', 'restore');
  });

  test('shows import notices and playback errors as alerts', async () => {
    library.notice = 'The selected file could not be imported.';
    player.error = 'Audio could not start.';
    await render();
    const alerts = root.container.queryAll(node => node.props.accessibilityRole === 'alert').map(node => text(node));
    expect(alerts).toEqual([library.notice, player.error]);
  });

  if (!wide) {
    test.each([true, false])('Back handles available history: %s', async canGoBack => {
      mockRouter.canGoBack.mockReturnValue(canGoBack);
      await render();
      await press('Back');
      if (canGoBack) {
        expect(mockRouter.back).toHaveBeenCalledTimes(1);
        expect(mockRouter.replace).not.toHaveBeenCalled();
      } else {
        expect(mockRouter.replace).toHaveBeenCalledWith('/');
        expect(mockRouter.back).not.toHaveBeenCalled();
      }
    });
  }
});
