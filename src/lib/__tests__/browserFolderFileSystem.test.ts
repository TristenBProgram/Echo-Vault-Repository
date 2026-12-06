/**
 * Tests the web "Scan a folder" file-system port (CWE-59 / CWE-22): a picked
 * folder becomes a virtual tree the AudioFileManager can walk, unsafe
 * relative paths never enter the tree, and nothing outside it can be named.
 * Run: npx jest src/lib/__tests__/browserFolderFileSystem.test.ts
 */
import { AudioFileManager } from '../audioFileManager';
import {
  BROWSER_FOLDER_ROOT,
  createBrowserFolderFileSystem,
  type FileLike,
} from '../browserFolderFileSystem';

const ID3 = [0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0, 0];
const WAV = [...'RIFF'].map(c => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WAVE'].map(c => c.charCodeAt(0)));
const TEXT = [...'just some plain text'].map(c => c.charCodeAt(0));

/** A File-like object backed by bytes; `slices` records every read. */
function fakeFile(relativePath: string, bytes: number[], slices: [number, number][] = []): FileLike {
  const data = new Uint8Array(bytes);
  return {
    name: relativePath.split('/').pop() ?? relativePath,
    size: data.length,
    webkitRelativePath: relativePath,
    lastModified: 1,
    slice(start = 0, end = data.length) {
      slices.push([start, end]);
      return { arrayBuffer: async () => data.slice(start, end).buffer };
    },
  };
}

const silentLogger = { info: jest.fn(), warn: jest.fn() };

describe('createBrowserFolderFileSystem', () => {
  it('uses the shared top folder as the scan folder', () => {
    const tree = createBrowserFolderFileSystem([fakeFile('Music/a.mp3', ID3), fakeFile('Music/x/b.mp3', ID3)]);
    expect(tree.folder).toBe(`${BROWSER_FOLDER_ROOT}/Music`);
    expect(tree.fileCount).toBe(2);
  });

  it('falls back to the virtual root for loose files without a folder', () => {
    const loose = { ...fakeFile('', ID3), name: 'a.mp3' };
    const tree = createBrowserFolderFileSystem([loose]);
    expect(tree.folder).toBe(BROWSER_FOLDER_ROOT);
    expect(tree.fileAt('/picked/a.mp3')).toBe(loose);
  });

  it('lists folders and describes entries without ever reporting links', async () => {
    const tree = createBrowserFolderFileSystem([
      fakeFile('Music/b.mp3', ID3),
      fakeFile('Music/a/b/c/deep.mp3', ID3),
    ]);
    expect(await tree.fs.readdir('/picked/Music')).toEqual(['a', 'b.mp3']);
    expect(await tree.fs.lstat('/picked/Music/a/b')).toMatchObject({ kind: 'directory' });
    expect(await tree.fs.lstat('/picked/Music/b.mp3')).toMatchObject({ kind: 'file', sizeBytes: ID3.length });
    expect(await tree.fs.realpath('/picked/Music/a/../b.mp3')).toBe('/picked/Music/b.mp3');
  });

  it('answers ENOENT for any path outside the picked files', async () => {
    const tree = createBrowserFolderFileSystem([fakeFile('Music/a.mp3', ID3)]);
    for (const path of ['/etc/passwd', '/picked/Other/a.mp3', '/picked/Music/missing.mp3', 'relative']) {
      await expect(tree.fs.lstat(path)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(tree.fs.realpath(path)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(tree.fs.readHeader(path, 12)).rejects.toMatchObject({ code: 'ENOENT' });
    }
    await expect(tree.fs.readdir('/picked/Music/a.mp3')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps traversal and malformed relative paths out of the tree', () => {
    const tree = createBrowserFolderFileSystem([
      fakeFile('Music/ok.mp3', ID3),
      fakeFile('Music/../../etc/evil.mp3', ID3),
      fakeFile('Music/./dot.mp3', ID3),
      fakeFile('Music//empty.mp3', ID3),
      fakeFile('Music\\win.mp3', ID3),
      fakeFile('Music/nul\0.mp3', ID3),
      fakeFile('/absolute.mp3', ID3),
    ]);
    expect(tree.fileCount).toBe(1);
    expect(tree.rejected).toHaveLength(6);
    expect(tree.fileAt('/etc/evil.mp3')).toBeUndefined();
  });

  it('reads only the requested header bytes', async () => {
    const slices: [number, number][] = [];
    const tree = createBrowserFolderFileSystem([fakeFile('Music/a.mp3', [...ID3, 1, 2, 3, 4], slices)]);
    const header = await tree.fs.readHeader('/picked/Music/a.mp3', 4);
    expect([...header]).toEqual(ID3.slice(0, 4));
    expect(slices).toEqual([[0, 4]]);
  });

  it('keeps the first of two files with the same path', () => {
    const first = fakeFile('Music/a.mp3', ID3);
    const tree = createBrowserFolderFileSystem([first, fakeFile('Music/a.mp3', WAV)]);
    expect(tree.fileAt('/picked/Music/a.mp3')).toBe(first);
  });
});

describe('AudioFileManager over a picked folder', () => {
  it('accepts real audio, skips other files and disguised audio, and walks nested folders', async () => {
    const tree = createBrowserFolderFileSystem([
      fakeFile('Music/Artist - Song.mp3', ID3),
      fakeFile('Music/clip.wav', WAV),
      fakeFile('Music/notes.txt', TEXT),
      fakeFile('Music/a/b/c/Deep - Track.mp3', ID3),
      fakeFile('Music/disguised.mp3', TEXT),
    ]);
    const manager = new AudioFileManager(tree.fs, [tree.folder], undefined, silentLogger);
    const report = await manager.findAudioFiles(tree.folder);

    expect(report.audioFiles.map(f => f.name).sort()).toEqual(['Artist - Song.mp3', 'Deep - Track.mp3', 'clip.wav']);
    expect(report.skipped).toEqual(expect.arrayContaining([
      { path: '/picked/Music/notes.txt', reason: 'UNSUPPORTED_TYPE' },
      { path: '/picked/Music/disguised.mp3', reason: 'SIGNATURE_MISMATCH' },
    ]));
    expect(report.errors).toEqual([]);
    for (const file of report.audioFiles) expect(tree.fileAt(file.path)).toBeDefined();
  });

  it('cannot be pointed at a folder outside the pick', async () => {
    const tree = createBrowserFolderFileSystem([fakeFile('Music/a.mp3', ID3)]);
    const manager = new AudioFileManager(tree.fs, [tree.folder], undefined, silentLogger);
    await expect(manager.findAudioFiles('/etc')).rejects.toMatchObject({ code: 'RESTRICTED' });
    await expect(manager.findAudioFiles('/picked/Music/../Other')).rejects.toMatchObject({ code: 'RESTRICTED' });
  });

  it('records an unreadable file as an error and carries on', async () => {
    const broken: FileLike = {
      ...fakeFile('Music/broken.mp3', ID3),
      slice: () => ({ arrayBuffer: () => Promise.reject(new Error('read failed')) }),
    };
    const tree = createBrowserFolderFileSystem([broken, fakeFile('Music/good.mp3', ID3)]);
    const manager = new AudioFileManager(tree.fs, [tree.folder], undefined, silentLogger);
    const report = await manager.findAudioFiles(tree.folder);
    expect(report.audioFiles.map(f => f.name)).toEqual(['good.mp3']);
    expect(report.errors).toEqual([{ path: '/picked/Music/broken.mp3', message: 'read failed' }]);
  });
});
