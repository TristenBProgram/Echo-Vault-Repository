/**
 * Unit tests for src/lib/safePath.ts (CWE-59 / CWE-22 path safety).
 * Run: npx jest src/lib/__tests__/safePath.test.ts
 */
import { isInsideFolder, normalizeFileUri } from '../safePath';

const MUSIC = 'file:///data/app/Documents/music/';

describe('normalizeFileUri', () => {
  it('resolves . and .. segments', () => {
    expect(normalizeFileUri('file:///a/./b/../c.mp3')).toBe('file:///a/c.mp3');
  });

  it('decodes percent-encoding once', () => {
    expect(normalizeFileUri('file:///a/My%20Song.mp3')).toBe('file:///a/My Song.mp3');
  });

  it.each([
    ['not a file URI', 'content://media/audio/1'],
    ['a relative path', 'music/song.mp3'],
    ['climbing above the root', 'file:///../etc/passwd'],
    ['a null byte', 'file:///a/song.mp3%00.txt'],
    ['a backslash', 'file:///a\\..\\b'],
    ['double encoding', 'file:///a/%252e%252e/b'],
    ['malformed encoding', 'file:///a/%E0%A4%A'],
  ])('rejects %s', (_label, uri) => {
    expect(normalizeFileUri(uri)).toBeNull();
  });
});

describe('isInsideFolder', () => {
  it('accepts a file inside the folder', () => {
    expect(isInsideFolder(MUSIC, `${MUSIC}123-song.mp3`)).toBe(true);
  });

  it('works whether or not the folder URI ends in a slash', () => {
    expect(isInsideFolder(MUSIC.slice(0, -1), `${MUSIC}song.mp3`)).toBe(true);
  });

  it.each([
    ['the folder itself', MUSIC],
    ['a sibling file', 'file:///data/app/Documents/library.json'],
    ['a folder with the same prefix', 'file:///data/app/Documents/music-backup/song.mp3'],
    ['.. traversal', `${MUSIC}../library.json`],
    ['encoded .. traversal', `${MUSIC}%2e%2e/library.json`],
    ['a system file', 'file:///etc/hosts'],
    ['a content URI', 'content://media/external/audio/1'],
  ])('rejects %s', (_label, uri) => {
    expect(isInsideFolder(MUSIC, uri)).toBe(false);
  });

  it('never treats the file system root as an approved folder', () => {
    expect(isInsideFolder('file:///', 'file:///etc/hosts')).toBe(false);
  });
});
