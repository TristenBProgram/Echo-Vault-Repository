/**
 * Library service tests: tracks CRUD, audio upload/download with Range,
 * plays/recents, validation errors, and published events.
 */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createLibraryApp } from '../library/app';
import { parseRange } from '../library/range';
import type { Running } from '../shared/http';
import { api, enc, eventSink, serve, tempDir, trackBody, waitFor } from './helpers';

describe('library service', () => {
  let lib: Running;
  let sink: Awaited<ReturnType<typeof eventSink>>;
  let tmp: ReturnType<typeof tempDir>;
  const base = () => `${lib.url}/api/v1`;

  before(async () => {
    tmp = tempDir('library');
    sink = await eventSink();
    lib = await serve(await createLibraryApp({ dataDir: tmp.dir, gatewayUrl: sink.url, maxAudioBytes: 1024 }));
  });
  after(async () => {
    await lib.close();
    await sink.close();
    tmp.cleanup();
  });

  it('GET /health answers ok', async () => {
    const res = await api(base(), '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
  });

  it('PUT /tracks/:id creates (201) then updates (200)', async () => {
    const id = 'file:///music/a song.mp3';
    const created = await api(base(), `/tracks/${enc(id)}`, { method: 'PUT', body: trackBody(id) });
    assert.equal(created.status, 201);
    assert.equal(created.body.id, id);
    assert.equal(created.body.uri, `file:///music/${enc(id)}.mp3`);
    assert.match(created.headers.get('location')!, /\/api\/v1\/tracks\//);
    const updated = await api(base(), `/tracks/${enc(id)}`, { method: 'PUT', body: trackBody(id, { title: 'New' }) });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.title, 'New');
  });

  it('PUT /tracks/:id rejects bad bodies and ids', async () => {
    const mismatch = await api(base(), '/tracks/x', { method: 'PUT', body: trackBody('y') });
    assert.equal(mismatch.status, 400);
    assert.equal(mismatch.body.error.code, 'id_mismatch');
    const badSource = await api(base(), '/tracks/x', { method: 'PUT', body: trackBody('x', { source: 'cloud' }) });
    assert.equal(badSource.status, 400);
    assert.equal(badSource.body.error.code, 'validation_error');
    const negative = await api(base(), '/tracks/x', { method: 'PUT', body: trackBody('x', { duration: -1 }) });
    assert.equal(negative.status, 400);
    const notJson = await api(base(), '/tracks/x', { method: 'PUT', body: '{nope', headers: { 'Content-Type': 'application/json' } });
    assert.equal(notJson.status, 400);
    assert.equal(notJson.body.error.code, 'invalid_json');
    const long = 'a'.repeat(201);
    const tooLong = await api(base(), `/tracks/${long}`, { method: 'PUT', body: trackBody(long) });
    assert.equal(tooLong.status, 400);
    assert.equal(tooLong.body.error.code, 'invalid_id');
    const control = await api(base(), `/tracks/${enc('a\u0001b')}`);
    assert.equal(control.status, 400);
    assert.equal(control.body.error.code, 'invalid_id');
    const huge = await api(base(), '/tracks/x', { method: 'PUT', body: { ...trackBody('x'), pad: 'x'.repeat(1_100_000) } });
    assert.equal(huge.status, 413);
  });

  it('GET /tracks lists newest first; GET /tracks/:id finds or 404s', async () => {
    await api(base(), '/tracks/old', { method: 'PUT', body: trackBody('old', { addedAt: 1 }) });
    await api(base(), '/tracks/new', { method: 'PUT', body: trackBody('new', { addedAt: 2_000_000_000_000 }) });
    const list = await api(base(), '/tracks');
    assert.equal(list.status, 200);
    assert.equal(list.body[0].id, 'new');
    assert.equal(list.body.at(-1).id, 'old');
    assert.equal((await api(base(), '/tracks/old')).body.addedAt, 1);
    const missing = await api(base(), '/tracks/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'not_found');
  });

  it('PATCH /tracks/:id updates fields, validates, 404s', async () => {
    const res = await api(base(), '/tracks/old', { method: 'PATCH', body: { title: 'Renamed', duration: 99 } });
    assert.equal(res.status, 200);
    assert.equal(res.body.title, 'Renamed');
    assert.equal(res.body.duration, 99);
    assert.equal(res.body.artist, 'Artist A');
    assert.equal((await api(base(), '/tracks/old', { method: 'PATCH', body: {} })).status, 400);
    assert.equal((await api(base(), '/tracks/old', { method: 'PATCH', body: { title: '  ' } })).status, 400);
    assert.equal((await api(base(), '/tracks/nope', { method: 'PATCH', body: { title: 'x' } })).status, 404);
  });

  it('PUT/GET /tracks/:id/audio stores bytes and serves ranges', async () => {
    const id = '../../etc/passwd';
    await api(base(), `/tracks/${enc(id)}`, { method: 'PUT', body: trackBody(id) });
    const bytes = Buffer.from('0123456789abcdefghij');
    const put = await fetch(`${base()}/tracks/${enc(id)}/audio`, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: bytes });
    assert.equal(put.status, 204);
    // File names are hashes, never the raw id.
    const files = readdirSync(path.join(tmp.dir, 'audio'));
    assert.ok(files.every(name => /^[0-9a-f]{64}$/.test(name)), files.join());

    const track = await api(base(), `/tracks/${enc(id)}`);
    assert.equal(track.body.uri, `/api/v1/tracks/${enc(id)}/audio`);

    const full = await fetch(`${base()}/tracks/${enc(id)}/audio`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'audio/mpeg');
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.equal(await full.text(), bytes.toString());

    const part = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=2-5' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 2-5/20');
    assert.equal(part.headers.get('content-length'), '4');
    assert.equal(await part.text(), '2345');

    const open = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=15-' } });
    assert.equal(await open.text(), 'fghij');
    const suffix = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=-3' } });
    assert.equal(suffix.status, 206);
    assert.equal(await suffix.text(), 'hij');

    const bad = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=50-60' } });
    assert.equal(bad.status, 416);
    assert.equal(bad.headers.get('content-range'), 'bytes */20');
    assert.equal(((await bad.json()) as any).error.code, 'range_not_satisfiable');
  });

  it('PUT /tracks/:id/audio validates type, size, emptiness and track', async () => {
    const url = `${base()}/tracks/old/audio`;
    assert.equal((await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'x' })).status, 415);
    assert.equal((await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: '' })).status, 400);
    const big = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: Buffer.alloc(2048) });
    assert.equal(big.status, 413);
    assert.equal(((await big.json()) as any).error.code, 'payload_too_large');
    // Chunked upload (no Content-Length) is limited while streaming.
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(512));
        controller.close();
      },
    });
    const chunked = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: stream, duplex: 'half' } as RequestInit);
    assert.equal(chunked.status, 413);
    const missing = await fetch(`${base()}/tracks/nope/audio`, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: 'x' });
    assert.equal(missing.status, 404);
    // No upload leftovers after failures.
    assert.ok(readdirSync(path.join(tmp.dir, 'audio')).every(name => !name.endsWith('.tmp')));
    // A track without audio 404s on GET.
    const noAudio = await api(base(), '/tracks/old/audio');
    assert.equal(noAudio.status, 404);
    assert.equal(noAudio.body.error.code, 'audio_not_found');
  });

  it('rejects an oversized Content-Length before reading the body', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(`${base()}/tracks/old/audio`, {
        method: 'PUT',
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(300 * 1024 * 1024) },
      }, res => {
        res.resume();
        resolve(res.statusCode!);
        req.destroy();
      });
      req.on('error', reject);
      req.write('partial');
    });
    assert.equal(status, 413);
  });

  it('POST /tracks/:id/plays updates recents and publishes track.played', async () => {
    assert.equal((await api(base(), '/tracks/old/plays', { method: 'POST' })).status, 204);
    assert.equal((await api(base(), '/tracks/new/plays', { method: 'POST' })).status, 204);
    assert.equal((await api(base(), '/tracks/old/plays', { method: 'POST' })).status, 204);
    const recents = await api(base(), '/recents');
    assert.deepEqual(recents.body, ['old', 'new']);
    assert.equal((await api(base(), '/tracks/nope/plays', { method: 'POST' })).status, 404);
    await waitFor(() => sink.events.filter(e => e.type === 'track.played').length === 3);
  });

  it('DELETE /tracks/:id removes track, audio and recents and publishes track.deleted', async () => {
    const id = '../../etc/passwd';
    await api(base(), `/tracks/${enc(id)}/plays`, { method: 'POST' });
    assert.equal((await api(base(), `/tracks/${enc(id)}`, { method: 'DELETE' })).status, 204);
    assert.equal((await api(base(), `/tracks/${enc(id)}`)).status, 404);
    assert.equal((await api(base(), `/tracks/${enc(id)}/audio`)).status, 404);
    assert.ok(!(await api(base(), '/recents')).body.includes(id));
    assert.equal(readdirSync(path.join(tmp.dir, 'audio')).length, 0);
    assert.equal((await api(base(), `/tracks/${enc(id)}`, { method: 'DELETE' })).status, 404);
    const event = await waitFor(() => sink.events.find(e => e.type === 'track.deleted'));
    assert.deepEqual(event?.payload, { trackId: id });
  });

  it('persists to disk and reloads', async () => {
    const reloaded = await serve(await createLibraryApp({ dataDir: tmp.dir, gatewayUrl: sink.url }));
    try {
      const list = await api(`${reloaded.url}/api/v1`, '/tracks');
      assert.deepEqual(list.body.map((t: { id: string }) => t.id).sort(), ['file:///music/a song.mp3', 'new', 'old']);
      assert.deepEqual((await api(`${reloaded.url}/api/v1`, '/recents')).body, ['old', 'new']);
    } finally {
      await reloaded.close();
    }
  });

  it('keeps working when the gateway (event bus) is down', async () => {
    const dir = tempDir('library-nobus');
    const solo = await serve(await createLibraryApp({ dataDir: dir.dir, gatewayUrl: 'http://127.0.0.1:9' }));
    try {
      const b = `${solo.url}/api/v1`;
      await api(b, '/tracks/t', { method: 'PUT', body: trackBody('t') });
      assert.equal((await api(b, '/tracks/t/plays', { method: 'POST' })).status, 204);
      assert.equal((await api(b, '/tracks/t', { method: 'DELETE' })).status, 204);
    } finally {
      await solo.close();
      dir.cleanup();
    }
  });

  it('answers unknown routes with JSON 404', async () => {
    const res = await api(base(), '/nothing');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'not_found');
  });
});

describe('parseRange', () => {
  it('handles the single-range forms', () => {
    assert.deepEqual(parseRange(undefined, 10), { kind: 'full' });
    assert.deepEqual(parseRange('bytes=0-0', 10), { kind: 'partial', start: 0, end: 0 });
    assert.deepEqual(parseRange('bytes=5-100', 10), { kind: 'partial', start: 5, end: 9 });
    assert.deepEqual(parseRange('bytes=-20', 10), { kind: 'partial', start: 0, end: 9 });
    assert.deepEqual(parseRange('bytes=0-1,4-5', 10), { kind: 'full' });
  });
  it('rejects malformed and unsatisfiable ranges', () => {
    for (const header of ['bytes=10-', 'bytes=5-2', 'bytes=-0', 'bytes=-', 'items=0-1', 'bytes=a-b']) {
      assert.deepEqual(parseRange(header, 10), { kind: 'unsatisfiable' }, header);
    }
    assert.deepEqual(parseRange('bytes=0-', 0), { kind: 'unsatisfiable' });
  });
});
