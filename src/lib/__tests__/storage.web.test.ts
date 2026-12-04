import { loadSavedState, saveState, type SavedState } from '../storage';
import { getBrowserAudioUri } from '../browserAudioStorage';

let savedContent: string | null = null;
const mockLocalStorage = {
  getItem: jest.fn(() => savedContent),
  setItem: jest.fn((_key: string, value: string) => {
    savedContent = value;
  }),
};

jest.mock('react-native', () => {
  return { Platform: { OS: 'web' } };
});

jest.mock('expo-file-system', () => ({
  File: jest.fn(() => {
    throw new Error('Native file storage must not be used on web.');
  }),
  Paths: { document: 'file:///documents/' },
}));
jest.mock('../browserAudioStorage', () => ({
  getBrowserAudioUri: jest.fn(() => Promise.resolve('blob:restored-audio')),
  isBrowserAudioId: (id: string) => id.startsWith('echo-vault-audio:'),
}));

const getAudioUri = jest.mocked(getBrowserAudioUri);

beforeEach(() => {
  savedContent = null;
  jest.clearAllMocks();
  getAudioUri.mockResolvedValue('blob:restored-audio');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockLocalStorage },
  });
});

it('saves and restores the library through browser storage without constructing native files', async () => {
  const state: SavedState = {
    tracks: [{
      id: 'echo-vault-audio:test',
      uri: 'blob:current-audio',
      title: 'Song',
      artist: 'Artist',
      duration: 0,
      addedAt: 1,
      source: 'imported',
    }],
    recentIds: [],
    playlists: [],
    recommendationPreferences: { likedIds: [], hiddenIds: [], preferredArtists: ['Alpha'] },
  };

  saveState(state);

  const savedState = {
    ...state,
    tracks: [{ ...state.tracks[0], uri: state.tracks[0].id }],
  };
  expect(mockLocalStorage.setItem).toHaveBeenCalledWith('echo-vault:library', JSON.stringify(savedState));
  await expect(loadSavedState()).resolves.toEqual({
    ...state,
    tracks: [{ ...state.tracks[0], uri: 'blob:restored-audio' }],
  });
  expect(getAudioUri).toHaveBeenCalledWith('echo-vault-audio:test');
});
