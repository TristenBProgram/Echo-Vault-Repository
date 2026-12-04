/**
 * Gateway tests: the whole system wired together on ephemeral ports.
 * Covers proxying for every service, streaming audio uploads and Range
 * downloads, CORS, 404/502 handling, aggregated health, and the event bus
 * (deleting a track end-to-end removes it from playlists and preferences).
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { GatewayConfig } from '../gateway/config';
import { routeFor } from '../gateway/config';
import { createGateway } from '../gateway/server';
import { createLibraryApp } from '../library/app';
import { createPlaylistApp } from '../playlist/app';
import { createRecommendationApp } from '../recommendation/app';
import { listen, type Running } from '../shared/http';
import { createLogger } from '../shared/logger';
import { api, enc, serve, tempDir, trackBody, waitFor } from './helpers';

describe('api gateway', () => {
  const config: GatewayConfig = { services: { library: '', playlist: '', recommendation: '' }, corsOrigin: '*' };
  const dirs = [tempDir('gw-lib'), tempDir('gw-pl'), tempDir('gw-rec'), tempDir('gw-music')];
  // One real MP3 (ID3 header) in the library's approved music folder.
  const music = path.join(realpathSync(dirs[3].dir), 'music');
  mkdirSync(music);
  writeFileSync(path.join(music, 'Gateway Artist - Scanned.mp3'), Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00 audio', 'latin1'));
  let gateway: Running;
  let lib: Running;
  let pl: Running;
  let rec: Running;
  const base = () => `${gateway.url}/api/v1`;

  before(async () => {
    // The gateway starts first so the services know where to publish events;
    // its config is read per request, so the service URLs are filled in after.
    gateway = await listen(createGateway(config, createLogger('gateway')), 0);
    const common = { gatewayUrl: gateway.url };
    lib = await serve(await createLibraryApp({ ...common, dataDir: dirs[0].dir, musicDirs: music }));
    pl = await serve(await createPlaylistApp({ ...common, dataDir: dirs[1].dir }));
    rec = await serve(await createRecommendationApp({ ...common, dataDir: dirs[2].dir, libraryUrl: lib.url }));
    config.services = { library: lib.url, playlist: pl.url, recommendation: rec.url };
  });
  after(async () => {
    await Promise.all([gateway.close(), lib.close(), pl.close(), rec.close()]);
    for (const dir of dirs) dir.cleanup();
  });

  it('routes paths to the owning service on segment boundaries', () => {
    assert.equal(routeFor('/api/v1/tracks'), 'library');
    assert.equal(routeFor('/api/v1/tracks/a%2Fb/audio'), 'library');
    assert.equal(routeFor('/api/v1/recents'), 'library');
    assert.equal(routeFor('/api/v1/recents/x'), undefined);
    assert.equal(routeFor('/api/v1/scans'), 'library');
    assert.equal(routeFor('/api/v1/scans/latest'), 'library');
    assert.equal(routeFor('/api/v1/scansX'), undefined);
    assert.equal(routeFor('/api/v1/playlists/p/tracks'), 'playlist');
    assert.equal(routeFor('/api/v1/recommendations/preferences'), 'recommendation');
    assert.equal(routeFor('/api/v1/tracksX'), undefined);
    assert.equal(routeFor('/internal/events'), undefined);
  });

  it('GET /api/v1/health reports every service up', async () => {
    const res = await api(base(), '/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok', services: { library: 'up', playlist: 'up', recommendation: 'up' } });
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
  });

  it('answers CORS preflights', async () => {
    const res = await fetch(`${base()}/tracks/x/audio`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:8081', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type,range' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET,PUT,POST,PATCH,DELETE,OPTIONS');
    assert.equal(res.headers.get('access-control-allow-headers'), 'Content-Type, Range');
  });

  it('proxies library requests incl. streamed audio and Range', async () => {
    const id = 'file:///storage/emulated/0/Music/song #1.mp3';
    const put = await api(base(), `/tracks/${enc(id)}`, { method: 'PUT', body: trackBody(id, { artist: 'Gamma' }) });
    assert.equal(put.status, 201);
    assert.equal(put.headers.get('access-control-allow-origin'), '*');

    const audio = randomBytes(5 * 1024 * 1024);
    const upload = await fetch(`${base()}/tracks/${enc(id)}/audio`, { method: 'PUT', headers: { 'Content-Type': 'audio/mpeg' }, body: audio });
    assert.equal(upload.status, 204);

    const full = await fetch(`${base()}/tracks/${enc(id)}/audio`);
    assert.equal(full.status, 200);
    assert.ok(Buffer.from(await full.arrayBuffer()).equals(audio));

    const part = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: 'bytes=1000-1999' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 1000-1999/${audio.length}`);
    assert.equal(part.headers.get('accept-ranges'), 'bytes');
    assert.match(part.headers.get('access-control-expose-headers')!, /Content-Range/);
    assert.ok(Buffer.from(await part.arrayBuffer()).equals(audio.subarray(1000, 2000)));

    const bad = await fetch(`${base()}/tracks/${enc(id)}/audio`, { headers: { Range: `bytes=${audio.length}-` } });
    assert.equal(bad.status, 416);
    await bad.body?.cancel();

    assert.equal((await api(base(), `/tracks/${enc(id)}/plays`, { method: 'POST' })).status, 204);
    assert.deepEqual((await api(base(), '/recents')).body, [id]);
    assert.equal((await api(base(), '/tracks')).body.length, 1);
    const missing = await api(base(), '/tracks/missing');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'not_found');
  });

  it('proxies playlist and recommendation requests', async () => {
    const id = 'file:///storage/emulated/0/Music/song #1.mp3';
    const created = await api(base(), '/playlists/mix', {
      method: 'PUT',
      body: { id: 'mix', name: 'Mix', category: 'Party', trackIds: [], createdAt: 1, updatedAt: 1 },
    });
    assert.equal(created.status, 201);
    const added = await api(base(), '/playlists/mix/tracks', { method: 'POST', body: { trackId: id } });
    assert.deepEqual(added.body.trackIds, [id]);
    assert.equal((await api(base(), '/playlists')).body.length, 1);

    const recs = await api(base(), '/recommendations?mode=personal&limit=5');
    assert.equal(recs.status, 200);
    assert.equal(recs.body[0].track.id, id);
    const liked = await api(base(), '/recommendations/feedback', { method: 'POST', body: { trackId: id, action: 'like' } });
    assert.deepEqual(liked.body, { likedIds: [id], hiddenIds: [] });
  });

  it('fans track.deleted out: deleting a track removes it from playlists and preferences', async () => {
    const id = 'file:///storage/emulated/0/Music/song #1.mp3';
    assert.equal((await api(base(), `/tracks/${enc(id)}`, { method: 'DELETE' })).status, 204);
    await waitFor(async () => (await api(base(), '/playlists/mix')).body.trackIds.length === 0);
    await waitFor(async () => (await api(base(), '/recommendations/preferences')).body.likedIds.length === 0);
    assert.deepEqual((await api(base(), '/recents')).body, []);
  });

  it('POST /internal/events validates and accepts events', async () => {
    const ok = await api(gateway.url, '/internal/events', { method: 'POST', body: { type: 'track.played', payload: { trackId: 'x' } } });
    assert.equal(ok.status, 202);
    assert.deepEqual(ok.body, { status: 'accepted', type: 'track.played', subscribers: [] });
    const unknown = await api(gateway.url, '/internal/events', { method: 'POST', body: { type: 'custom.thing' } });
    assert.equal(unknown.status, 202);
    for (const body of ['{bad', JSON.stringify({ payload: {} }), JSON.stringify({ type: 'Bad Type' }), JSON.stringify({ type: 'a.b', payload: [] })]) {
      const res = await api(gateway.url, '/internal/events', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
      assert.equal(res.status, 400, body);
    }
    const big = await api(gateway.url, '/internal/events', { method: 'POST', body: { type: 'a.b', payload: { x: 'y'.repeat(70_000) } } });
    assert.equal(big.status, 413);
    assert.equal((await api(gateway.url, '/internal/events')).status, 405);
  });

  it('answers unknown paths with JSON 404', async () => {
    for (const path of ['/api/v1/nothing', '/api/v1/tracksX', '/']) {
      const res = await api(gateway.url, path);
      assert.equal(res.status, 404, path);
      assert.equal(res.body.error.code, 'not_found');
    }
  });

  it('proxies /api/v1/scans to the library: scan, report, stream', async () => {
    const res = await api(base(), '/scans', { method: 'POST', body: {} });
    assert.equal(res.status, 200);
    assert.equal(res.body.found, 1);
    assert.equal(res.body.added, 1);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual((await api(base(), '/scans/latest')).body, res.body);
    const outside = await api(base(), '/scans', { method: 'POST', body: { directory: '/etc' } });
    assert.equal(outside.status, 403);

    const track = ((await api(base(), '/tracks')).body as { id: string; title: string; source: string }[]).find(t => t.source === 'device')!;
    assert.equal(track.title, 'Scanned');
    const part = await fetch(`${base()}/tracks/${enc(track.id)}/audio`, { headers: { Range: 'bytes=0-2' } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), 'ID3');
  });

  it('reports degraded health and 502 when a service is down', async () => {
    await rec.close();
    const health = await api(base(), '/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'degraded', services: { library: 'up', playlist: 'up', recommendation: 'down' } });
    const res = await api(base(), '/recommendations');
    assert.equal(res.status, 502);
    assert.equal(res.body.error.code, 'service_unavailable');
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    // Other services keep working, and the bus tolerates the dead subscriber.
    assert.equal((await api(base(), '/tracks/t2', { method: 'PUT', body: trackBody('t2') })).status, 201);
    assert.equal((await api(base(), '/tracks/t2', { method: 'DELETE' })).status, 204);
  });
});
