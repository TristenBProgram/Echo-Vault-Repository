/**
 * Scan Device (server) security tests: `POST /api/v1/scans`,
 * `GET /api/v1/scans/latest` and streaming scanned tracks, against REAL temp
 * folders with REAL symbolic links (CWE-59), through the real Node
 * FileSystemPort. Covers the Scan Device test spreadsheet at API level plus
 * the link, loop, disguised-file and swap-after-scan attacks.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createLibraryApp } from '../library/app';
import { scannedTrackId } from '../library/scanService';
import type { Running } from '../shared/http';
import { api, enc, eventSink, serve, tempDir, waitFor } from './helpers';

/** A real MP3 start: an ID3v2 tag header followed by an MPEG-1 Layer III frame header. */
const MP3 = Buffer.concat([
  Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from([0xff, 0xfb, 0x90, 0x64]),
  Buffer.alloc(2048, 0x55),
]);

/** A real 44-byte RIFF/WAVE header (PCM, mono, 8 kHz, 8-bit) plus a little silence. */
function wavBytes(): Buffer {
  const data = Buffer.alloc(1024, 0x80);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const WAV = wavBytes();
const SECRET = Buffer.concat([MP3.subarray(0, 14), Buffer.from('TOP-SECRET-OUTSIDE-THE-MUSIC-FOLDER')]);

/** Writes a file, creating its parent folders. */
function put(file: string, bytes: Buffer | string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

describe('library scans (real disk, real symlinks)', () => {
  let tmp: ReturnType<typeof tempDir>;
  let music: string; // canonical approved root
  let outside: string;
  let lib: Running;
  let sink: Awaited<ReturnType<typeof eventSink>>;
  const base = () => `${lib.url}/api/v1`;
  const scan = (directory?: unknown) =>
    api(base(), '/scans', { method: 'POST', body: directory === undefined ? {} : { directory } });

  before(async () => {
    tmp = tempDir('scan');
    // realpath: macOS's temp dir lives behind the /var -> /private/var link.
    const root = realpathSync(tmp.dir);
    music = path.join(root, 'music');
    outside = path.join(root, 'outside');
    put(path.join(outside, 'secret.mp3'), SECRET);
    put(path.join(outside, 'passwords.txt'), 'hunter2');

    put(path.join(music, 'valid', 'Daft Punk - Around the World.mp3'), MP3);
    put(path.join(music, 'valid', 'Boards of Canada - Roygbiv.wav'), WAV);
    put(path.join(music, 'one', 'Only One.mp3'), MP3);
    mkdirSync(path.join(music, 'empty'), { recursive: true });
    put(path.join(music, 'text', 'notes.txt'), 'just notes');
    put(path.join(music, 'text', 'readme.txt'), 'more notes');
    put(path.join(music, 'deep', 'a', 'b', 'c', 'd', 'e', 'Deep Song.mp3'), MP3);
    // 255 characters is the default maximum name length (and the file-system limit).
    put(path.join(music, 'names', `${'n'.repeat(251)}.mp3`), MP3);
    put(path.join(music, 'disguised', 'not really.mp3'), 'This is plain text, not audio at all.');
    // CWE-59: a link to a file outside the root, and a folder link back up the tree (a loop).
    mkdirSync(path.join(music, 'links'), { recursive: true });
    symlinkSync(path.join(outside, 'secret.mp3'), path.join(music, 'links', 'escape.mp3'));
    put(path.join(music, 'loop', 'Loop Song.mp3'), MP3);
    symlinkSync('..', path.join(music, 'loop', 'back'));
    symlinkSync(outside, path.join(music, 'outside-link'));
    put(path.join(music, 'swap', 'Swap Me.mp3'), MP3);
    put(path.join(music, 'replace', 'Replace Me.mp3'), MP3);

    sink = await eventSink();
    lib = await serve(await createLibraryApp({ dataDir: path.join(root, 'data'), gatewayUrl: sink.url, musicDirs: music }));
  });
  after(async () => {
    await lib.close();
    await sink.close();
    tmp.cleanup();
  });

  it('GET /scans/latest is 404 before the first scan', async () => {
    const res = await api(base(), '/scans/latest');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'no_scan');
  });

  it('valid folder with .mp3 and .wav: both are added as device tracks', async () => {
    const res = await scan(path.join(music, 'valid'));
    assert.equal(res.status, 200);
    assert.equal(res.body.found, 2);
    assert.equal(res.body.added, 2);
    assert.deepEqual(res.body.skipped, []);
    assert.deepEqual(res.body.errors, []);
    assert.equal(res.body.foldersVisited, 1);
    assert.equal(typeof res.body.durationMs, 'number');

    const tracks = (await api(base(), '/tracks')).body as { id: string; title: string; artist: string; source: string; uri: string }[];
    const titles = tracks.map(t => `${t.artist} / ${t.title}`).sort();
    assert.deepEqual(titles, ['Boards of Canada / Roygbiv', 'Daft Punk / Around the World']);
    for (const track of tracks) {
      assert.equal(track.source, 'device');
      assert.match(track.id, /^scan-[0-9a-f]{40}$/);
      assert.equal(track.uri, `/api/v1/tracks/${enc(track.id)}/audio`);
    }
    // The server's absolute paths never reach a client.
    assert.ok(!JSON.stringify(tracks).includes(music));
    assert.ok(!JSON.stringify(res.body).includes(music));
  });

  it('streams a scanned track, with Range, from the music folder', async () => {
    const id = scannedTrackId(path.join(music, 'valid', 'Boards of Canada - Roygbiv.wav'));
    const full = await fetch(`${base()}/tracks/${enc(id)}/audio`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'audio/wav');
    assert.ok(Buffer.from(await full.arrayBuffer()).equals(WAV));
    const part = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=0-11' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-11/${WAV.length}`);
    assert.equal(Buffer.from(await part.arrayBuffer()).toString('latin1'), 'RIFF\x24\x04\x00\x00WAVE');
  });

  it('rescanning the same folder adds nothing new', async () => {
    const res = await scan(path.join(music, 'valid'));
    assert.equal(res.body.found, 2);
    assert.equal(res.body.added, 0);
  });

  it('null or empty directory -> 400', async () => {
    for (const directory of [null, '', '   ', 42]) {
      const res = await scan(directory);
      assert.equal(res.status, 400, JSON.stringify(directory));
      assert.equal(res.body.error.code, 'invalid_path');
    }
    const relative = await scan('music/valid');
    assert.equal(relative.status, 400);
    const notObject = await api(base(), '/scans', { method: 'POST', body: '"x"', headers: { 'Content-Type': 'application/json' } });
    assert.equal(notObject.status, 400);
  });

  it('non-existent folder -> 404', async () => {
    const res = await scan(path.join(music, 'does-not-exist'));
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
    assert.ok(!JSON.stringify(res.body).includes(music));
  });

  it('folder outside MUSIC_DIRS -> 403', async () => {
    for (const directory of [outside, '/etc', path.join(music, '..', 'outside')]) {
      const res = await scan(directory);
      assert.equal(res.status, 403, directory);
      assert.equal(res.body.error.code, 'restricted');
    }
  });

  it('a requested folder reached through a symlink -> 403 (never followed)', async () => {
    assert.equal((await scan(path.join(music, 'outside-link'))).status, 403);
    const res = await scan(path.join(music, 'loop', 'back', 'valid'));
    assert.equal(res.status, 403);
  });

  it('exactly one audio file', async () => {
    const res = await scan(path.join(music, 'one'));
    assert.equal(res.status, 200);
    assert.equal(res.body.found, 1);
    assert.equal(res.body.added, 1);
  });

  it('a file name at the maximum length (255) is accepted', async () => {
    const res = await scan(path.join(music, 'names'));
    assert.equal(res.body.found, 1);
    assert.deepEqual(res.body.skipped, []);
  });

  it('a file name one over the maximum length is skipped as NAME_TOO_LONG', async () => {
    // File systems cap names at 255 bytes, so "one over" is tested by lowering the limit by one.
    const data = tempDir('scan-names');
    const strict = await serve(await createLibraryApp({
      dataDir: data.dir,
      gatewayUrl: sink.url,
      musicDirs: music,
      scanLimits: { maxFileSizeBytes: 500 * 1024 * 1024, maxFileNameLength: 254, maxDepth: 12, maxFilesPerScan: 10_000 },
    }));
    try {
      const res = await api(`${strict.url}/api/v1`, '/scans', { method: 'POST', body: { directory: path.join(music, 'names') } });
      assert.equal(res.body.found, 0);
      assert.deepEqual(res.body.skipped, [{ path: `names/${'n'.repeat(251)}.mp3`, reason: 'NAME_TOO_LONG' }]);
    } finally {
      await strict.close();
      data.cleanup();
    }
  });

  it('empty folder: finds nothing, no errors', async () => {
    const res = await scan(path.join(music, 'empty'));
    assert.equal(res.status, 200);
    assert.deepEqual({ found: res.body.found, skipped: res.body.skipped, errors: res.body.errors }, { found: 0, skipped: [], errors: [] });
  });

  it('folder with only .txt files: finds nothing, skips them as UNSUPPORTED_TYPE', async () => {
    const res = await scan(path.join(music, 'text'));
    assert.equal(res.body.found, 0);
    assert.deepEqual(
      res.body.skipped.map((s: { reason: string }) => s.reason),
      ['UNSUPPORTED_TYPE', 'UNSUPPORTED_TYPE'],
    );
  });

  it('deeply nested folder: finds the song five levels down', async () => {
    const res = await scan(path.join(music, 'deep'));
    assert.equal(res.body.found, 1);
    assert.equal(res.body.foldersVisited, 6);
  });

  it('CWE-59: a symlinked file pointing outside is skipped (SYMLINK), not added, and not readable', async () => {
    const res = await scan(path.join(music, 'links'));
    assert.equal(res.body.found, 0);
    assert.deepEqual(res.body.skipped, [{ path: 'links/escape.mp3', reason: 'SYMLINK' }]);
    // Neither the link's path nor its target became a track...
    for (const p of [path.join(music, 'links', 'escape.mp3'), path.join(outside, 'secret.mp3')]) {
      assert.equal((await api(base(), `/tracks/${enc(scannedTrackId(p))}`)).status, 404);
    }
    // ...and no track streams the outside file's bytes.
    for (const track of (await api(base(), '/tracks')).body as { id: string }[]) {
      const audio = Buffer.from(await (await fetch(`${base()}/tracks/${enc(track.id)}/audio`)).arrayBuffer());
      assert.ok(!audio.includes('TOP-SECRET'), track.id);
    }
  });

  it('CWE-59: a symlinked folder loop finishes and is not followed', async () => {
    const res = await scan(path.join(music, 'loop'));
    assert.equal(res.status, 200);
    assert.equal(res.body.found, 1);
    assert.deepEqual(res.body.skipped, [{ path: 'loop/back', reason: 'SYMLINK' }]);
  });

  it('a disguised .mp3 containing text is skipped as SIGNATURE_MISMATCH', async () => {
    const res = await scan(path.join(music, 'disguised'));
    assert.equal(res.body.found, 0);
    assert.deepEqual(res.body.skipped, [{ path: 'disguised/not really.mp3', reason: 'SIGNATURE_MISMATCH' }]);
  });

  it('CWE-59: a scanned file replaced by a symlink after the scan is refused when streamed', async () => {
    const file = path.join(music, 'swap', 'Swap Me.mp3');
    assert.equal((await scan(path.join(music, 'swap'))).body.added, 1);
    const id = scannedTrackId(file);
    assert.equal((await fetch(`${base()}/tracks/${enc(id)}/audio`)).status, 200);

    unlinkSync(file);
    symlinkSync(path.join(outside, 'secret.mp3'), file);
    const refused = await fetch(`${base()}/tracks/${enc(id)}/audio`);
    assert.equal(refused.status, 404);
    const body = await refused.json() as { error: { code: string } };
    assert.equal(body.error.code, 'audio_not_found');
  });

  it('a scanned file swapped for a different file (new inode) is refused when streamed', async () => {
    const file = path.join(music, 'replace', 'Replace Me.mp3');
    await scan(path.join(music, 'replace'));
    const id = scannedTrackId(file);
    put(`${file}.new`, SECRET);
    renameSync(`${file}.new`, file);
    assert.equal((await fetch(`${base()}/tracks/${enc(id)}/audio`)).status, 404);
  });

  it('a scanned track cannot be re-pointed by a client', async () => {
    const id = scannedTrackId(path.join(music, 'one', 'Only One.mp3'));
    const replaced = await api(base(), `/tracks/${enc(id)}`, {
      method: 'PUT',
      body: { id, uri: 'file:///etc/passwd', title: 'Renamed', artist: 'X', duration: 1, addedAt: 1, source: 'imported' },
    });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.body.uri, `/api/v1/tracks/${enc(id)}/audio`);
    assert.equal(replaced.body.source, 'device');
    const upload = await fetch(`${base()}/tracks/${enc(id)}/audio`, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: MP3 });
    assert.equal(upload.status, 409);
  });

  it('deleting a scanned track removes the library entry but never the file', async () => {
    const file = path.join(music, 'one', 'Only One.mp3');
    const id = scannedTrackId(file);
    assert.equal((await api(base(), `/tracks/${enc(id)}`, { method: 'DELETE' })).status, 204);
    assert.equal((await api(base(), `/tracks/${enc(id)}`)).status, 404);
    assert.ok(readFileSync(file).equals(MP3));
  });

  it('with no body, scans every approved folder; reports, persists and publishes scan.completed', async () => {
    const res = await api(base(), '/scans', { method: 'POST' });
    assert.equal(res.status, 200);
    assert.ok(res.body.found >= 7, `found ${res.body.found}`);
    const reasons = new Set(res.body.skipped.map((s: { reason: string }) => s.reason));
    for (const reason of ['SYMLINK', 'SIGNATURE_MISMATCH', 'UNSUPPORTED_TYPE']) assert.ok(reasons.has(reason), reason);
    // The outside folder link is skipped, never walked.
    assert.ok(res.body.skipped.some((s: { path: string; reason: string }) => s.path === 'outside-link' && s.reason === 'SYMLINK'));
    assert.ok(!JSON.stringify(res.body).includes(music));

    const latest = await api(base(), '/scans/latest');
    assert.equal(latest.status, 200);
    assert.deepEqual(latest.body, res.body);
    const event = await waitFor(() =>
      sink.events.findLast(e => e.type === 'scan.completed' && (e.payload as { found: number }).found === res.body.found),
    );
    assert.deepEqual(event!.payload, {
      found: res.body.found,
      added: res.body.added,
      skipped: res.body.skipped.length,
      errors: res.body.errors.length,
    });
  });

  it('the last report survives a restart', async () => {
    const again = await serve(await createLibraryApp({ dataDir: path.join(realpathSync(tmp.dir), 'data'), gatewayUrl: sink.url, musicDirs: music }));
    try {
      assert.equal((await api(`${again.url}/api/v1`, '/scans/latest')).status, 200);
    } finally {
      await again.close();
    }
  });
});

describe('library scans: configuration', () => {
  it('without usable MUSIC_DIRS scanning is disabled with a clear error', async () => {
    const tmp = tempDir('scan-off');
    const sink = await eventSink();
    // "/" and a missing folder are dropped at startup, leaving no approved roots.
    const lib = await serve(await createLibraryApp({
      dataDir: tmp.dir,
      gatewayUrl: sink.url,
      musicDirs: ['/', path.join(tmp.dir, 'missing'), 'relative/music'].join(path.delimiter),
    }));
    try {
      const res = await api(`${lib.url}/api/v1`, '/scans', { method: 'POST', body: {} });
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, 'scanning_disabled');
      assert.match(res.body.error.message, /MUSIC_DIRS/);
    } finally {
      await lib.close();
      await sink.close();
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });
});
