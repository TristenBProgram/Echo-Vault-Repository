/**
 * CWE-59 tests for the scanner's file access: imported songs may only be
 * copied into, or deleted from, the app's own music folder.
 * Run: npx jest src/lib/__tests__/scannerLinkSafety.test.ts
 */
import type { Track } from '../../types';
import { deleteImportedFile } from '../scanner';

const mockFiles = new Set<string>();

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-media-library', () => ({
  AssetField: { MEDIA_TYPE: 'mediaType' },
  MediaType: { AUDIO: 'audio' },
  Query: jest.fn(),
  requestPermissionsAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts
    .map(part => (typeof part === 'string' ? part : part.uri).replace(/\/$/, ''))
    .join('/');
  class FakeDirectory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = `${join(parts)}/`; }
  }
  class FakeFile {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    get exists() { return mockFiles.has(this.uri); }
    delete() { mockFiles.delete(this.uri); }
  }
  return { Directory: FakeDirectory, File: FakeFile, Paths: { document: 'file:///documents' } };
});

const imported = (uri: string): Track => ({
  id: uri, uri, fileName: 'song.mp3', title: 'Song', artist: 'Artist',
  duration: 0, addedAt: 1, source: 'imported',
});

const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

beforeEach(() => {
  mockFiles.clear();
  warn.mockClear();
});

describe('deleteImportedFile', () => {
  it('deletes an imported song inside the music folder', () => {
    mockFiles.add('file:///documents/music/1-song.mp3');
    expect(deleteImportedFile(imported('file:///documents/music/1-song.mp3'))).toBe(true);
    expect(mockFiles.size).toBe(0);
  });

  it.each([
    ['the saved library file', 'file:///documents/library.json'],
    ['.. traversal', 'file:///documents/music/../library.json'],
    ['encoded traversal', 'file:///documents/music/%2e%2e/library.json'],
    ['a look-alike folder', 'file:///documents/music-old/song.mp3'],
    ['a system file', 'file:///etc/hosts'],
  ])('refuses to delete %s and logs it', (_label, uri) => {
    mockFiles.add(uri);
    expect(deleteImportedFile(imported(uri))).toBe(false);
    expect(mockFiles.has(uri)).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[security]'), uri);
  });

  it('never deletes songs found by scanning the device', () => {
    const uri = 'file:///documents/music/1-song.mp3';
    mockFiles.add(uri);
    expect(deleteImportedFile({ ...imported(uri), source: 'device' })).toBe(false);
    expect(mockFiles.has(uri)).toBe(true);
  });
});
