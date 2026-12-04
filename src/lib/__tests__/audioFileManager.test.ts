/**
 * Tests for the ScanDevice scanner (src/lib/audioFileManager.ts).
 *
 * Uses an in-memory FileSystemPort so symlink, loop and "real path escapes"
 * cases run safely and identically on every machine and in CI.
 * Run: npx jest src/lib/__tests__/audioFileManager.test.ts
 */
import {
  AudioFileManager,
  ScanError,
  type ScanLogger,
  type ScanReport,
} from '../audioFileManager';
import {
  FakeFileSystem,
  fsError,
  MP3_BYTES,
  TEXT_BYTES,
  WAV_BYTES,
  type FakeNode,
} from '../fakeFileSystem';
import { DEFAULT_SCAN_LIMITS, type ScanLimits } from '../scanConfig';

const MUSIC = '/storage/music';
const mp3: FakeNode = { kind: 'file', bytes: MP3_BYTES };
const wav: FakeNode = { kind: 'file', bytes: WAV_BYTES };
const txt: FakeNode = { kind: 'file', bytes: TEXT_BYTES };

function fakeLogger(): ScanLogger & { info: jest.Mock; warn: jest.Mock } {
  return { info: jest.fn(), warn: jest.fn() };
}

function setup(
  tree: Record<string, FakeNode>,
  limits: Partial<ScanLimits> = {},
): { fs: FakeFileSystem; manager: AudioFileManager; logger: ReturnType<typeof fakeLogger> } {
  const fs = new FakeFileSystem({ [MUSIC]: { kind: 'directory' }, ...tree });
  const logger = fakeLogger();
  const manager = new AudioFileManager(fs, [MUSIC], { ...DEFAULT_SCAN_LIMITS, ...limits }, logger);
  return { fs, manager, logger };
}

const foundNames = (report: ScanReport) => report.audioFiles.map((f) => f.name).sort();
const reasonFor = (report: ScanReport, path: string) =>
  report.skipped.find((s) => s.path === path)?.reason;

async function expectScanError(promise: Promise<unknown>, code: ScanError['code']) {
  await expect(promise).rejects.toBeInstanceOf(ScanError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe('Test findAudioFiles()', () => {
  describe('correct input', () => {
    it('finds supported audio files (.mp3, .wav) in a valid folder', async () => {
      const { manager } = setup({
        [`${MUSIC}/a.mp3`]: mp3,
        [`${MUSIC}/b.wav`]: wav,
      });
      const report = await manager.findAudioFiles(MUSIC);

      expect(foundNames(report)).toEqual(['a.mp3', 'b.wav']);
      expect(report.errors).toEqual([]);
      expect(report.foldersVisited).toBe(1);
      expect(manager.audioFiles).toHaveLength(2);
    });

    it('finds files in subfolders of an approved folder', async () => {
      const { manager } = setup({ [`${MUSIC}/album/one.mp3`]: mp3 });
      const report = await manager.findAudioFiles(`${MUSIC}/album`);
      expect(foundNames(report)).toEqual(['one.mp3']);
    });
  });

  describe('incorrect input', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['an empty string', ''],
      ['whitespace', '   '],
      ['a relative path', 'storage/music'],
      ['a path with a null byte', `${MUSIC}\0/x`],
    ])('rejects %s with INVALID_PATH', async (_label, input) => {
      const { manager } = setup({});
      await expectScanError(manager.findAudioFiles(input), 'INVALID_PATH');
    });

    it('rejects a non-existent path with NOT_FOUND', async () => {
      const { manager } = setup({});
      await expectScanError(manager.findAudioFiles(`${MUSIC}/missing`), 'NOT_FOUND');
    });

    it('rejects a folder outside the approved folders with RESTRICTED and logs it', async () => {
      const { manager, logger, fs } = setup({ '/etc/secret.mp3': mp3 });
      await expectScanError(manager.findAudioFiles('/etc'), 'RESTRICTED');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('[security]'),
        expect.objectContaining({ path: '/etc' }),
      );
      expect(fs.lstatCalls).toEqual([]); // rejected before touching the disk
    });

    it('rejects ".." tricks that climb out of the approved folder', async () => {
      const { manager } = setup({});
      await expectScanError(manager.findAudioFiles(`${MUSIC}/../../etc`), 'RESTRICTED');
    });

    it('rejects a restricted (permission denied) folder with RESTRICTED', async () => {
      const { manager, fs } = setup({ [`${MUSIC}/private`]: { kind: 'directory' } });
      fs.failOn('lstat', `${MUSIC}/private`, fsError('EACCES'));
      await expectScanError(manager.findAudioFiles(`${MUSIC}/private`), 'RESTRICTED');
    });

    it('rejects a file path (not a folder) with INVALID_PATH', async () => {
      const { manager } = setup({ [`${MUSIC}/a.mp3`]: mp3 });
      await expectScanError(manager.findAudioFiles(`${MUSIC}/a.mp3`), 'INVALID_PATH');
    });
  });

  describe('boundary cases', () => {
    it('finds exactly one audio file', async () => {
      const { manager } = setup({ [`${MUSIC}/only.mp3`]: mp3 });
      const report = await manager.findAudioFiles(MUSIC);
      expect(foundNames(report)).toEqual(['only.mp3']);
    });

    it('accepts a file name at exactly the max length and rejects one character over', async () => {
      const max = 20;
      const atMax = `${'a'.repeat(max - 4)}.mp3`;
      const overMax = `${'b'.repeat(max - 3)}.mp3`;
      const { manager } = setup(
        { [`${MUSIC}/${atMax}`]: mp3, [`${MUSIC}/${overMax}`]: mp3 },
        { maxFileNameLength: max },
      );
      const report = await manager.findAudioFiles(MUSIC);

      expect(atMax).toHaveLength(max);
      expect(foundNames(report)).toEqual([atMax]);
      expect(reasonFor(report, `${MUSIC}/${overMax}`)).toBe('NAME_TOO_LONG');
    });

    it('accepts a name at the default 255-character limit', async () => {
      const atMax = `${'a'.repeat(251)}.mp3`;
      const { manager } = setup({ [`${MUSIC}/${atMax}`]: mp3 });
      expect(foundNames(await manager.findAudioFiles(MUSIC))).toEqual([atMax]);
    });
  });

  describe('edge cases', () => {
    it('returns an empty report for an empty folder', async () => {
      const { manager } = setup({});
      const report = await manager.findAudioFiles(MUSIC);
      expect(report).toEqual({ audioFiles: [], skipped: [], errors: [], foldersVisited: 1 });
    });

    it('finds nothing in a folder with only unsupported types (.txt)', async () => {
      const { manager } = setup({ [`${MUSIC}/notes.txt`]: txt, [`${MUSIC}/readme.md`]: txt });
      const report = await manager.findAudioFiles(MUSIC);
      expect(report.audioFiles).toEqual([]);
      expect(report.skipped.map((s) => s.reason)).toEqual(['UNSUPPORTED_TYPE', 'UNSUPPORTED_TYPE']);
    });

    it('finds files in deeply nested subfolders within the depth limit', async () => {
      const deep = `${MUSIC}/1/2/3/4/5/6/7/8/9/10`;
      const { manager } = setup({ [`${deep}/deep.mp3`]: mp3, [`${MUSIC}/1/top.wav`]: wav });
      const report = await manager.findAudioFiles(MUSIC);
      expect(foundNames(report)).toEqual(['deep.mp3', 'top.wav']);
      expect(report.foldersVisited).toBe(11);
    });
  });
});

describe('CWE-59 link safety (findAudioFiles)', () => {
  it('never follows a symlinked file that points outside the approved folder', async () => {
    const link = `${MUSIC}/evil.mp3`;
    const { manager, logger, fs } = setup({
      '/etc/passwd.mp3': mp3,
      [link]: { kind: 'symlink', target: '/etc/passwd.mp3' },
    });
    const report = await manager.findAudioFiles(MUSIC);

    expect(report.audioFiles).toEqual([]);
    expect(reasonFor(report, link)).toBe('SYMLINK');
    expect(fs.lstatCalls).not.toContain('/etc/passwd.mp3');
    expect(logger.warn).toHaveBeenCalledWith('[security] Skipped symbolic link', { path: link });
  });

  it('skips a symlinked folder that loops back to its parent and still finishes', async () => {
    const loop = `${MUSIC}/album/again`;
    const { manager } = setup({
      [`${MUSIC}/album/song.mp3`]: mp3,
      [loop]: { kind: 'symlink', target: MUSIC },
    });
    const report = await manager.findAudioFiles(MUSIC);

    expect(foundNames(report)).toEqual(['song.mp3']);
    expect(reasonFor(report, loop)).toBe('SYMLINK');
    expect(report.foldersVisited).toBe(2);
  });

  it('detects a loop through two paths to the same folder (bind mount) with the visited set', async () => {
    const { manager } = setup({
      [`${MUSIC}/a`]: { kind: 'directory', id: 'same-folder' },
      [`${MUSIC}/a/song.mp3`]: mp3,
      [`${MUSIC}/b`]: { kind: 'directory', id: 'same-folder' },
    });
    const report = await manager.findAudioFiles(MUSIC);

    expect(report.skipped).toContainEqual({ path: `${MUSIC}/b`, reason: 'LOOP' });
    expect(report.foldersVisited).toBe(2);
  });

  it('refuses to start from a symlinked folder', async () => {
    const { manager } = setup({
      '/etc/x.mp3': mp3,
      [`${MUSIC}/shortcut`]: { kind: 'symlink', target: '/etc' },
    });
    await expectScanError(manager.findAudioFiles(`${MUSIC}/shortcut`), 'RESTRICTED');
  });

  it('blocks and logs a file whose real path escapes the approved folder', async () => {
    const path = `${MUSIC}/hardlink.mp3`;
    const { manager, fs, logger } = setup({ [path]: mp3 });
    fs.setRealpath(path, '/data/other-app/secret.mp3');
    const report = await manager.findAudioFiles(MUSIC);

    expect(report.audioFiles).toEqual([]);
    expect(reasonFor(report, path)).toBe('OUTSIDE_APPROVED_FOLDER');
    expect(logger.warn).toHaveBeenCalledWith(
      '[security] Blocked file resolving outside approved folders',
      { path, realPath: '/data/other-app/secret.mp3' },
    );
  });

  it('skips directory entry names that try to traverse ("..", "/")', async () => {
    const { manager, fs } = setup({ [`${MUSIC}/ok.mp3`]: mp3 });
    jest.spyOn(fs, 'readdir').mockResolvedValueOnce(['ok.mp3', '..', '../../etc/x.mp3']);
    const report = await manager.findAudioFiles(MUSIC);

    expect(foundNames(report)).toEqual(['ok.mp3']);
    expect(report.skipped.map((s) => s.reason)).toEqual(['INVALID_NAME', 'INVALID_NAME']);
  });

  it('skips files whose content does not match their extension (disguised files)', async () => {
    const { manager } = setup({ [`${MUSIC}/fake.mp3`]: txt, [`${MUSIC}/real.mp3`]: mp3 });
    const report = await manager.findAudioFiles(MUSIC);
    expect(foundNames(report)).toEqual(['real.mp3']);
    expect(reasonFor(report, `${MUSIC}/fake.mp3`)).toBe('SIGNATURE_MISMATCH');
  });

  it('skips devices, pipes and other non-regular files', async () => {
    const { manager } = setup({ [`${MUSIC}/pipe.mp3`]: { kind: 'other' } });
    const report = await manager.findAudioFiles(MUSIC);
    expect(reasonFor(report, `${MUSIC}/pipe.mp3`)).toBe('NOT_REGULAR_FILE');
  });

  it('ignores "/" as an approved folder (approving the whole disk)', async () => {
    const fs = new FakeFileSystem({ '/etc/x.mp3': mp3 });
    const manager = new AudioFileManager(fs, ['/'], DEFAULT_SCAN_LIMITS, fakeLogger());
    await expectScanError(manager.findAudioFiles('/etc'), 'RESTRICTED');
  });
});

describe('scan limits', () => {
  it('does not go deeper than maxDepth', async () => {
    const { manager } = setup(
      { [`${MUSIC}/1/2/ok.mp3`]: mp3, [`${MUSIC}/1/2/3/too-deep.mp3`]: mp3 },
      { maxDepth: 2 },
    );
    const report = await manager.findAudioFiles(MUSIC);
    expect(foundNames(report)).toEqual(['ok.mp3']);
    expect(reasonFor(report, `${MUSIC}/1/2/3`)).toBe('MAX_DEPTH');
  });

  it('stops after maxFilesPerScan files', async () => {
    const tree = Object.fromEntries(
      [1, 2, 3, 4, 5].map((n) => [`${MUSIC}/${n}.mp3`, mp3] as const),
    );
    const { manager } = setup(tree, { maxFilesPerScan: 3 });
    const report = await manager.findAudioFiles(MUSIC);

    expect(report.audioFiles).toHaveLength(3);
    expect(report.skipped.filter((s) => s.reason === 'MAX_FILES')).toHaveLength(1);
  });

  it('skips files over the size limit without opening them', async () => {
    const big = `${MUSIC}/big.wav`;
    const { manager, fs } = setup({ [big]: { kind: 'file', bytes: WAV_BYTES, sizeBytes: 101 } }, {
      maxFileSizeBytes: 100,
    });
    const readHeader = jest.spyOn(fs, 'readHeader');
    const report = await manager.findAudioFiles(MUSIC);

    expect(reasonFor(report, big)).toBe('TOO_LARGE');
    expect(readHeader).not.toHaveBeenCalled();
  });
});

describe('reliability: one bad entry never stops the scan', () => {
  it.each([
    ['an unreadable subfolder', 'readdir', `${MUSIC}/locked`],
    ['an entry that cannot be stat-ed', 'lstat', `${MUSIC}/locked`],
    ['a file whose real path cannot be resolved', 'realpath', `${MUSIC}/locked/x.mp3`],
    ['a file whose header cannot be read', 'readHeader', `${MUSIC}/locked/x.mp3`],
  ] as const)('records %s as an error and keeps scanning', async (_label, op, failingPath) => {
    const { manager, fs, logger } = setup({
      [`${MUSIC}/locked/x.mp3`]: mp3,
      [`${MUSIC}/good.mp3`]: mp3,
      [`${MUSIC}/zz/later.wav`]: wav,
    });
    fs.failOn(op, failingPath, fsError('EIO', 'disk error'));
    const report = await manager.findAudioFiles(MUSIC);

    expect(foundNames(report)).toEqual(['good.mp3', 'later.wav']);
    expect(report.errors).toEqual([{ path: failingPath, message: 'disk error' }]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[scan] Could not read entry; skipped',
      { path: failingPath, message: 'disk error' },
    );
  });

  it('logs a summary of every scan (found, skipped, errors)', async () => {
    const { manager, logger } = setup({ [`${MUSIC}/a.mp3`]: mp3, [`${MUSIC}/b.txt`]: txt });
    await manager.findAudioFiles(MUSIC);
    expect(logger.info).toHaveBeenCalledWith('[scan] finished', {
      directory: MUSIC,
      found: 1,
      skipped: 1,
      errors: 0,
      foldersVisited: 1,
    });
  });

  it('does not add the same file twice across scans', async () => {
    const { manager } = setup({ [`${MUSIC}/a.mp3`]: mp3 });
    await manager.findAudioFiles(MUSIC);
    const second = await manager.findAudioFiles(MUSIC);

    expect(second.audioFiles).toEqual([]);
    expect(reasonFor(second, `${MUSIC}/a.mp3`)).toBe('DUPLICATE');
    expect(manager.audioFiles).toHaveLength(1);
  });
});

describe('AudioFileManager.isAudioFile', () => {
  it.each([
    ['song.mp3', true],
    ['SONG.WAV', true],
    ['a.flac', true],
    ['a.m4a', true],
    ['a.aac', true],
    ['a.ogg', true],
    ['notes.txt', false],
    ['song.mp3.exe', false],
    ['mp3', false],
    ['.mp3', false],
    ['', false],
  ])('%s -> %s', (name, expected) => {
    expect(AudioFileManager.isAudioFile(name)).toBe(expected);
  });
});

describe('addAudioFile', () => {
  const limits = { ...DEFAULT_SCAN_LIMITS, maxFileSizeBytes: 1000, maxFileNameLength: 12 };
  const newManager = () =>
    new AudioFileManager(new FakeFileSystem(), [MUSIC], limits, fakeLogger());

  it('accepts a valid file and exposes it read-only through audioFiles', () => {
    const manager = newManager();
    const result = manager.addAudioFile({ path: `${MUSIC}/a.mp3`, sizeBytes: 10, header: MP3_BYTES });

    expect(result).toEqual({
      ok: true,
      file: { path: `${MUSIC}/a.mp3`, name: 'a.mp3', extension: 'mp3', sizeBytes: 10 },
    });
    expect(Object.isFrozen(manager.audioFiles)).toBe(true);
  });

  it('accepts a file without a header (e.g. a media-store row) after the other checks', () => {
    expect(newManager().addAudioFile({ path: `${MUSIC}/a.wav`, sizeBytes: 10 }).ok).toBe(true);
  });

  it.each([
    ['an unsupported type', { path: `${MUSIC}/a.txt`, sizeBytes: 10 }, 'UNSUPPORTED_TYPE'],
    ['an oversize file', { path: `${MUSIC}/a.mp3`, sizeBytes: 1001 }, 'TOO_LARGE'],
    ['an empty file', { path: `${MUSIC}/a.mp3`, sizeBytes: 0 }, 'EMPTY_FILE'],
    ['a too-long name', { path: `${MUSIC}/123456789.mp3`, sizeBytes: 10 }, 'NAME_TOO_LONG'],
    ['a file outside the root', { path: '/etc/a.mp3', sizeBytes: 10 }, 'OUTSIDE_APPROVED_FOLDER'],
    ['a ".." escape', { path: `${MUSIC}/../a.mp3`, sizeBytes: 10 }, 'OUTSIDE_APPROVED_FOLDER'],
    ['a relative path', { path: 'a.mp3', sizeBytes: 10 }, 'INVALID_FILE'],
    ['a NaN size', { path: `${MUSIC}/a.mp3`, sizeBytes: NaN }, 'INVALID_FILE'],
    [
      'a disguised file',
      { path: `${MUSIC}/a.mp3`, sizeBytes: 10, header: TEXT_BYTES },
      'SIGNATURE_MISMATCH',
    ],
  ])('rejects %s', (_label, file, reason) => {
    const manager = newManager();
    expect(manager.addAudioFile(file)).toEqual({ ok: false, reason });
    expect(manager.audioFiles).toEqual([]);
  });

  it('rejects a duplicate', () => {
    const manager = newManager();
    manager.addAudioFile({ path: `${MUSIC}/a.mp3`, sizeBytes: 10 });
    expect(manager.addAudioFile({ path: `${MUSIC}/./a.mp3`, sizeBytes: 10 })).toEqual({
      ok: false,
      reason: 'DUPLICATE',
    });
  });

  it('never throws for malformed input', () => {
    const manager = newManager();
    expect(manager.addAudioFile(null as never)).toEqual({ ok: false, reason: 'INVALID_FILE' });
    expect(manager.addAudioFile({} as never)).toEqual({ ok: false, reason: 'INVALID_FILE' });
  });
});
