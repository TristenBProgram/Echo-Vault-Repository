import * as DocumentPicker from 'expo-document-picker';
import { deleteImportedFile, importFromFiles } from '../scanner';
import {
  deleteBrowserAudio,
  getBrowserAudioUri,
  saveBrowserAudio,
} from '../browserAudioStorage';

const pickedFile = new File(['audio'], 'Daft Punk - One More Time.mp3', {
  type: 'audio/mpeg',
  lastModified: 123,
});

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  Directory: jest.fn(() => {
    throw new Error('Native directories must not be used on web.');
  }),
  File: jest.fn(() => {
    throw new Error('Native files must not be used on web.');
  }),
  Paths: { document: 'file:///documents/' },
}));
jest.mock('expo-media-library', () => ({
  AssetField: { MEDIA_TYPE: 'mediaType' },
  MediaType: { AUDIO: 'audio' },
  Query: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));
jest.mock('../browserAudioStorage', () => ({
  createBrowserAudioId: jest.fn(() => 'echo-vault-audio:test'),
  deleteBrowserAudio: jest.fn(() => Promise.resolve()),
  getBrowserAudioUri: jest.fn(() => Promise.resolve('blob:echo-vault-audio')),
  isBrowserAudioId: (id: string) => id.startsWith('echo-vault-audio:'),
  saveBrowserAudio: jest.fn(() => Promise.resolve()),
}));

const picker = jest.mocked(DocumentPicker.getDocumentAsync);
const saveAudio = jest.mocked(saveBrowserAudio);
const getAudioUri = jest.mocked(getBrowserAudioUri);
const deleteAudio = jest.mocked(deleteBrowserAudio);

beforeEach(() => {
  jest.clearAllMocks();
  saveAudio.mockResolvedValue();
  getAudioUri.mockResolvedValue('blob:echo-vault-audio');
  deleteAudio.mockResolvedValue();
  picker.mockResolvedValue({
    canceled: false,
    assets: [{
      name: pickedFile.name,
      size: pickedFile.size,
      uri: 'blob:picker-audio',
      mimeType: pickedFile.type,
      lastModified: pickedFile.lastModified,
      file: pickedFile,
    }],
  });
});

it('imports browser-picked audio into persistent browser storage', async () => {
  const tracks = await importFromFiles();

  expect(picker).toHaveBeenCalledWith({
    type: 'audio/*',
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  });
  expect(saveAudio).toHaveBeenCalledWith('echo-vault-audio:test', pickedFile);
  expect(tracks).toEqual([{
    id: 'echo-vault-audio:test',
    uri: 'blob:echo-vault-audio',
    title: 'One More Time',
    artist: 'Daft Punk',
    duration: 0,
    addedAt: 123,
    source: 'imported',
  }]);

  deleteImportedFile(tracks[0]);
  expect(deleteAudio).toHaveBeenCalledWith('echo-vault-audio:test');
});

it('cleans up browser files and reports an import failure', async () => {
  saveAudio.mockRejectedValue(new Error('IndexedDB write failed'));

  await expect(importFromFiles()).rejects.toThrow('IndexedDB write failed');
  expect(deleteAudio).toHaveBeenCalledWith('echo-vault-audio:test');
});
