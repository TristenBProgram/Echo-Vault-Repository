/**
 * Unit tests for src/lib/safePath.ts (CWE-59 / CWE-22 path safety).
 * Run: npx jest src/lib/__tests__/safePath.test.ts
 */
import {
  isAtOrInsideAnyFolder,
  isInsideAnyFolder,
  isInsideFolder,
  isPathInside,
  joinPosixPath,
  normalizeFileUri,
  normalizePosixPath,
} from '../safePath';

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

describe('normalizePosixPath', () => {
  it('canonicalises repeated slashes, . and ..', () => {
    expect(normalizePosixPath('/a//b/./c/../d/')).toBe('/a/b/d');
    expect(normalizePosixPath('/')).toBe('/');
  });

  it.each([
    ['a relative path', 'a/b'],
    ['climbing above the root', '/a/../../b'],
    ['a null byte', '/a/b\0c'],
    ['a backslash', '/a\\b'],
    ['an empty string', ''],
  ])('rejects %s', (_label, path) => {
    expect(normalizePosixPath(path)).toBeNull();
  });
});

describe('isPathInside / isInsideAnyFolder / isAtOrInsideAnyFolder', () => {
  const ROOT = '/storage/music';

  it('accepts a path strictly inside the folder', () => {
    expect(isPathInside(ROOT, `${ROOT}/a/b.mp3`)).toBe(true);
  });

  it.each([
    ['the folder itself', ROOT],
    ['a same-prefix sibling', '/storage/music-backup/a.mp3'],
    ['.. traversal', `${ROOT}/../secret.mp3`],
    ['an unrelated path', '/etc/passwd'],
  ])('rejects %s', (_label, candidate) => {
    expect(isPathInside(ROOT, candidate)).toBe(false);
  });

  it('never approves "/" as a folder', () => {
    expect(isPathInside('/', '/etc/passwd')).toBe(false);
    expect(isAtOrInsideAnyFolder(['/'], '/')).toBe(false);
  });

  it('checks every approved folder', () => {
    expect(isInsideAnyFolder(['/x', ROOT], `${ROOT}/a.mp3`)).toBe(true);
    expect(isInsideAnyFolder(['/x', ROOT], '/y/a.mp3')).toBe(false);
  });

  it('lets a scan start at an approved folder itself', () => {
    expect(isAtOrInsideAnyFolder([ROOT], `${ROOT}/`)).toBe(true);
    expect(isAtOrInsideAnyFolder([ROOT], `${ROOT}/album`)).toBe(true);
    expect(isAtOrInsideAnyFolder([ROOT], '/storage')).toBe(false);
  });
});

describe('joinPosixPath', () => {
  it('joins a plain name', () => {
    expect(joinPosixPath('/a/b', 'c.mp3')).toBe('/a/b/c.mp3');
    expect(joinPosixPath('/', 'c.mp3')).toBe('/c.mp3');
  });

  it.each(['', '.', '..', '../x', 'a/b', 'a\\b'])('refuses the entry name %p', (name) => {
    expect(joinPosixPath('/a', name)).toBeNull();
  });
});
