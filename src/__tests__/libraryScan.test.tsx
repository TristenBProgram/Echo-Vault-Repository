/**
 * Scan Device reliability tests for the LibraryStore (99% monthly SLO): every
 * scan ends with the right notice, a cancelled folder pick says nothing, a
 * failed scan never touches the library, and `scan.completed` carries the
 * documented payload. The scanner is mocked; the repository is an in-memory fake.
 * Run: npx jest src/__tests__/libraryScan.test.tsx
 */
import React, { act } from 'react';
import { Platform } from 'react-native';
import { createRoot } from 'test-renderer';
import { LibraryProvider, useLibrary } from '../context/LibraryContext';
import type { LibrarySnapshot, Repository } from '../adapters/repository';
import { logger } from '../adapters/logger';
import { bus } from '../events/bus';
import { scanDevice } from '../lib/scanner';
import { SCAN_FAILED_NOTICE } from '../lib/scanNotice';
import { makeTrack } from '../lib/testUtils';
import type { Track } from '../types';

jest.mock('../lib/scanner', () => ({
  scanDevice: jest.fn(), importFromFiles: jest.fn(), deleteImportedFile: jest.fn(),
}));
jest.mock('../adapters/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  logBusEvents: jest.fn(),
}));

const mockScan = scanDevice as jest.Mock;

function fakeRepository(saved: LibrarySnapshot): jest.Mocked<Repository> {
  return {
    load: jest.fn().mockResolvedValue(saved),
    saveTracks: jest.fn().mockResolvedValue(undefined),
    deleteTrack: jest.fn().mockResolvedValue(undefined),
    recordPlay: jest.fn().mockResolvedValue(undefined),
    savePlaylist: jest.fn().mockResolvedValue(undefined),
    deletePlaylist: jest.fn().mockResolvedValue(undefined),
    savePreferences: jest.fn().mockResolvedValue(undefined),
  };
}

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
beforeAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });
afterAll(() => { environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment; });

describe('LibraryStore scans', () => {
  let root: ReturnType<typeof createRoot>;
  let library: ReturnType<typeof useLibrary>;
  let repo: jest.Mocked<Repository>;
  let saved: Track[];

  function Probe() {
    library = useLibrary();
    return null;
  }

  async function mount() {
    repo = fakeRepository({ tracks: saved, recentIds: [], playlists: [], preferences: { likedIds: [], hiddenIds: [] } });
    await act(async () => {
      root.render(<LibraryProvider repository={repo}><Probe /></LibraryProvider>);
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(Platform, 'OS', 'ios'); // no automatic Android rescan on load
    root = createRoot();
    saved = [
      makeTrack({ id: 'server-scan', source: 'device' }),
      makeTrack({ id: 'webaudio:old', source: 'imported' }),
    ];
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    jest.restoreAllMocks();
  });

  test('a successful scan shows the counts and emits the documented payload', async () => {
    await mount();
    mockScan.mockResolvedValue({
      ok: true,
      tracks: [makeTrack({ id: 'webaudio:scan-1', source: 'imported' }), makeTrack({ id: 'webaudio:scan-2', source: 'imported' })],
      report: { found: 5, added: 2, skipped: 3, errors: 0 },
    });
    const heard = jest.fn();
    const off = bus.on('scan.completed', heard);
    await act(async () => library.scan());
    off();

    expect(library.notice).toBe('Scan finished: 2 songs added, 3 skipped.');
    expect(heard).toHaveBeenCalledWith({ count: 2, found: 5, added: 2, skipped: 3, errors: 0 });
    expect(logger.info).toHaveBeenCalledWith('scan.finished', { count: 2, found: 5, added: 2, skipped: 3, errors: 0 });
    expect(library.scanning).toBe(false);
  });

  test('the notice mentions files that could not be read', async () => {
    await mount();
    mockScan.mockResolvedValue({
      ok: true, tracks: [makeTrack({ id: 'n1' })], report: { found: 3, added: 1, skipped: 1, errors: 1 },
    });
    await act(async () => library.scan());
    expect(library.notice).toBe('Scan finished: 1 song added, 1 skipped. 1 file couldn’t be read.');
  });

  test('"added" counts only songs that were new to the library', async () => {
    await mount();
    mockScan.mockResolvedValue({
      ok: true, tracks: [makeTrack({ id: 'server-scan' }), makeTrack({ id: 'fresh' })], report: { found: 2, added: 2, skipped: 0, errors: 0 },
    });
    await act(async () => library.scan());
    expect(library.notice).toBe('Scan finished: 1 song added, 0 skipped.');
  });

  test('a failed scan keeps the library and says it is safe', async () => {
    await mount();
    const before = library.tracks;
    mockScan.mockResolvedValue({ ok: false, reason: 'error', message: 'disk on fire' });
    await act(async () => library.scan());

    expect(library.notice).toBe(SCAN_FAILED_NOTICE);
    expect(library.tracks).toEqual(before);
    expect(repo.deleteTrack).not.toHaveBeenCalled();
    expect(repo.saveTracks).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('scan.failed', { reason: 'error', message: 'disk on fire' });
  });

  test('a scanner that throws anyway is treated as a failed scan', async () => {
    await mount();
    mockScan.mockRejectedValue(new Error('boom'));
    await act(async () => library.scan());
    expect(library.notice).toBe(SCAN_FAILED_NOTICE);
    expect(library.scanning).toBe(false);
    expect(library.tracks).toHaveLength(2);
  });

  test('cancelling the folder picker shows no notice and changes nothing', async () => {
    await mount();
    const heard = jest.fn();
    const off = bus.on('scan.completed', heard);
    mockScan.mockResolvedValue({ ok: false, reason: 'cancelled' });
    await act(async () => library.scan());
    off();
    expect(library.notice).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(library.tracks).toHaveLength(2);
  });

  test('a web folder scan only adds: it never removes server-scanned or imported songs', async () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    await mount();
    mockScan.mockResolvedValue({
      ok: true, tracks: [makeTrack({ id: 'webaudio:scan-1', source: 'imported' })], report: { found: 1, added: 1, skipped: 0, errors: 0 },
    });
    await act(async () => library.scan());
    expect(library.tracks.map(t => t.id)).toEqual(['server-scan', 'webaudio:old', 'webaudio:scan-1']);
    // The new song is saved through the repository (in server mode this uploads its audio).
    expect(repo.saveTracks).toHaveBeenCalledWith([expect.objectContaining({ id: 'webaudio:scan-1' })]);
    expect(repo.deleteTrack).not.toHaveBeenCalled();
  });
});
