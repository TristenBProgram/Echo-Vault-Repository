import { loadSavedState, saveState, type SavedState } from '../storage';
import {
  recommendTracks,
  normalizePreferences,
  updatePreferredArtist,
  updateRecommendationFeedback,
} from '../recommendations';
import { addRecent, mergeScan } from '../tracks';
import { getPlaylistTracks } from '../playlists';
import { makeTrack } from '../testUtils';

const mockFile = {
  exists: true,
  create: jest.fn(),
  text: jest.fn(),
  writeSync: jest.fn(),
};

jest.mock('expo-file-system', () => ({
  File: jest.fn(() => mockFile),
  Paths: { document: 'file:///documents/' },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockFile.exists = true;
  mockFile.writeSync.mockImplementation((value: string) => {
    mockFile.text.mockResolvedValue(value);
  });
});

it('loads pre-organizer libraries without losing recommendation history', async () => {
  const tracks = [makeTrack({ id: 'played' }), makeTrack({ id: 'next' })];
  mockFile.text.mockResolvedValue(JSON.stringify({ tracks, recentIds: ['played'] }));
  const saved = await loadSavedState();
  expect(saved).toEqual({
    tracks, recentIds: ['played'], playlists: [],
    recommendationPreferences: { likedIds: [], hiddenIds: [], preferredArtists: [] },
  });
  expect(recommendTracks(saved!.tracks, saved!.recentIds)[0].track.id).toBe('next');
});

it('preserves playlists and recommendation history together across saving and loading', async () => {
  const state: SavedState = {
    tracks: [makeTrack({ id: 'played' }), makeTrack({ id: 'next' })],
    recentIds: ['played'],
    recommendationPreferences: {
      likedIds: ['next'], hiddenIds: ['played'], preferredArtists: ['Artist'],
    },
    playlists: [{
      id: 'playlist', name: 'Favorites', category: 'Favorites',
      trackIds: ['next', 'played'], createdAt: 1, updatedAt: 2,
    }],
  };
  saveState(state);
  const saved = await loadSavedState();
  expect(saved).toEqual(state);
  expect(getPlaylistTracks(saved!.playlists[0], saved!.tracks).map(t => t.id))
    .toEqual(['next', 'played']);
  expect(recommendTracks(saved!.tracks, saved!.recentIds)[0].track.id).toBe('next');
  expect(recommendTracks(saved!.tracks, saved!.recentIds, 20, { preferences: saved!.recommendationPreferences })
    .map(pick => pick.track.id)).toEqual(['next']);
});

it('loads removed playlist songs safely while retaining valid recommendations', async () => {
  const state: SavedState = {
    tracks: [makeTrack({ id: 'remaining' })],
    recentIds: ['removed'],
    playlists: [{
      id: 'playlist', name: 'Mix', category: 'Custom',
      trackIds: ['removed', 'remaining'], createdAt: 1, updatedAt: 2,
    }],
  };
  saveState(state);
  const saved = (await loadSavedState())!;
  expect(getPlaylistTracks(saved.playlists[0], saved.tracks).map(t => t.id)).toEqual(['remaining']);
  expect(recommendTracks(saved.tracks, saved.recentIds).map(pick => pick.track.id)).toEqual(['remaining']);
});

it('keeps listening and feedback effective after a restart and device rescan', async () => {
  const tracks = [
    makeTrack({ id: 'played', artist: 'Alpha' }),
    makeTrack({ id: 'related', artist: 'Alpha' }),
    makeTrack({ id: 'hidden', artist: 'Beta' }),
  ];
  let preferences = normalizePreferences(null);
  preferences = updateRecommendationFeedback(preferences, 'related', 'like');
  preferences = updateRecommendationFeedback(preferences, 'hidden', 'hide');
  preferences = updatePreferredArtist(preferences, 'Alpha', true);
  saveState({ tracks, recentIds: addRecent([], 'played'), playlists: [], recommendationPreferences: preferences });

  const saved = (await loadSavedState())!;
  // The played file was deleted, and another Alpha song was downloaded.
  const rescanned = mergeScan(saved.tracks, [tracks[1], tracks[2], makeTrack({ id: 'new', artist: 'Alpha' })]);
  const options = { preferences: saved.recommendationPreferences };
  const picks = recommendTracks(rescanned, saved.recentIds, 20, options);
  expect(picks.map(pick => pick.track.id)).toEqual(['related', 'new']);
  expect(picks[0].reason).toBe('A song you liked');
  expect(recommendTracks(rescanned, saved.recentIds, 20, { ...options, mode: 'liked' })
    .map(pick => pick.track.id)).toEqual(['related']);
});

it('makes an older song discoverable once it leaves the last 20 distinct listens', async () => {
  const tracks = Array.from({ length: 21 }, (_, i) => makeTrack({ id: `song-${i}` }));
  let history: string[] = [];
  for (const track of tracks) history = addRecent(history, track.id);
  saveState({ tracks, recentIds: history, playlists: [] });
  const saved = (await loadSavedState())!;
  expect(saved.recentIds).toHaveLength(20);
  expect(recommendTracks(saved.tracks, saved.recentIds, 20, { mode: 'discover' })
    .map(pick => pick.track.id)).toEqual(['song-0']);
});

it('recovers malformed saved feedback without discarding the library or playlists', async () => {
  const tracks = [makeTrack({ id: 'a' }), makeTrack({ id: 'b' })];
  mockFile.text.mockResolvedValue(JSON.stringify({
    tracks, recentIds: [], playlists: [],
    recommendationPreferences: { likedIds: ['a', 'a', null], hiddenIds: ['b', 7] },
  }));
  const saved = (await loadSavedState())!;
  expect(saved.tracks).toEqual(tracks);
  expect(saved.recommendationPreferences).toEqual({
    likedIds: ['a'], hiddenIds: ['b'], preferredArtists: [],
  });
  expect(recommendTracks(saved.tracks, saved.recentIds, 20, { preferences: saved.recommendationPreferences })
    .map(pick => pick.track.id)).toEqual(['a']);
});
