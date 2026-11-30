import { loadSavedState, saveState } from '../lib/storage';

const mockFile = {
  exists: true,
  text: jest.fn(),
  create: jest.fn(),
  write: jest.fn(),
};

jest.mock('expo-file-system', () => ({
  File: jest.fn(() => mockFile),
  Paths: { document: 'documents' },
}));

describe('library storage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFile.exists = true;
  });

  test('saves and reloads playlists', async () => {
    const state = { tracks: [], recentIds: [], playlists: [{ id: '1', name: 'Study', category: 'Study' as const, trackIds: ['song'], createdAt: 1, updatedAt: 1 }] };
    await saveState(state);
    mockFile.text.mockResolvedValue(mockFile.write.mock.calls[0][0]);
    await expect(loadSavedState()).resolves.toEqual({ ...state, recommendationPreferences: { likedIds: [], hiddenIds: [] } });
  });

  test('reports read failures instead of treating them as an empty library', async () => {
    mockFile.text.mockRejectedValue(new Error('read failed'));
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(loadSavedState()).rejects.toThrow('read failed');
    warning.mockRestore();
  });

  test('reports write failures', async () => {
    mockFile.write.mockImplementationOnce(() => { throw new Error('disk full'); });
    await expect(saveState({ tracks: [], recentIds: [], playlists: [] })).rejects.toThrow('disk full');
    await expect(saveState({ tracks: [], recentIds: [], playlists: [] })).resolves.toBeUndefined();
  });
});
