/**
 * Playlist service tests: CRUD, rename, track membership, validation, the
 * `track.deleted` subscription, and published `playlist.changed` events.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createPlaylistApp } from '../playlist/app';
import type { Running } from '../shared/http';
import { api, enc, eventSink, serve, tempDir, waitFor } from './helpers';

const playlist = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, name: `List ${id}`, category: 'Chill', trackIds: [], createdAt: 1, updatedAt: 1, ...overrides,
});

describe('playlist service', () => {
  let svc: Running;
  let sink: Awaited<ReturnType<typeof eventSink>>;
  let tmp: ReturnType<typeof tempDir>;
  const base = () => `${svc.url}/api/v1`;

  before(async () => {
    tmp = tempDir('playlist');
    sink = await eventSink();
    svc = await serve(await createPlaylistApp({ dataDir: tmp.dir, gatewayUrl: sink.url }));
  });
  after(async () => {
    await svc.close();
    await sink.close();
    tmp.cleanup();
  });

  it('GET /health answers ok', async () => {
    assert.equal((await api(base(), '/health')).body.status, 'ok');
  });

  it('PUT /playlists/:id creates (201) then replaces (200)', async () => {
    const created = await api(base(), '/playlists/p1', { method: 'PUT', body: playlist('p1', { name: '  Gym  ', category: 'Workout', trackIds: ['a', 'a', 'b'] }) });
    assert.equal(created.status, 201);
    assert.equal(created.body.name, 'Gym');
    assert.deepEqual(created.body.trackIds, ['a', 'b']);
    const replaced = await api(base(), '/playlists/p1', { method: 'PUT', body: playlist('p1', { category: 'R&B', trackIds: ['a'] }) });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.body.category, 'R&B');
    await waitFor(() => sink.events.some(e => e.type === 'playlist.changed'));
  });

  it('PUT /playlists/:id validates name, category, ids', async () => {
    const cases = [
      playlist('p2', { name: '   ' }),
      playlist('p2', { category: 'Jazz' }),
      playlist('p2', { trackIds: 'a' }),
      playlist('p2', { trackIds: [''] }),
      playlist('p2', { createdAt: 'yesterday' }),
      playlist('other'),
    ];
    for (const body of cases) {
      const res = await api(base(), '/playlists/p2', { method: 'PUT', body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.ok(res.body.error.code);
    }
    assert.equal((await api(base(), '/playlists/p2', { method: 'PUT', body: [] })).status, 400);
  });

  it('GET /playlists and GET /playlists/:id', async () => {
    await api(base(), `/playlists/${enc('a/b c')}`, { method: 'PUT', body: playlist('a/b c', { createdAt: 5 }) });
    const list = await api(base(), '/playlists');
    assert.deepEqual(list.body.map((p: { id: string }) => p.id), ['p1', 'a/b c']);
    assert.equal((await api(base(), `/playlists/${enc('a/b c')}`)).body.name, 'List a/b c');
    assert.equal((await api(base(), '/playlists/nope')).status, 404);
  });

  it('PATCH /playlists/:id renames', async () => {
    const res = await api(base(), '/playlists/p1', { method: 'PATCH', body: { name: ' Focus ' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Focus');
    assert.ok(res.body.updatedAt > 1);
    assert.equal((await api(base(), '/playlists/p1', { method: 'PATCH', body: { name: '' } })).status, 400);
    assert.equal((await api(base(), '/playlists/p1', { method: 'PATCH', body: {} })).status, 400);
    assert.equal((await api(base(), '/playlists/nope', { method: 'PATCH', body: { name: 'x' } })).status, 404);
  });

  it('POST /playlists/:id/tracks adds without duplicates', async () => {
    const added = await api(base(), '/playlists/p1/tracks', { method: 'POST', body: { trackId: 'file:///z.mp3' } });
    assert.equal(added.status, 200);
    assert.deepEqual(added.body.trackIds, ['a', 'file:///z.mp3']);
    const again = await api(base(), '/playlists/p1/tracks', { method: 'POST', body: { trackId: 'file:///z.mp3' } });
    assert.deepEqual(again.body.trackIds, ['a', 'file:///z.mp3']);
    assert.equal((await api(base(), '/playlists/p1/tracks', { method: 'POST', body: {} })).status, 400);
    assert.equal((await api(base(), '/playlists/nope/tracks', { method: 'POST', body: { trackId: 'a' } })).status, 404);
  });

  it('DELETE /playlists/:id/tracks/:trackId removes a track', async () => {
    const res = await api(base(), `/playlists/p1/tracks/${enc('file:///z.mp3')}`, { method: 'DELETE' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.trackIds, ['a']);
    assert.equal((await api(base(), '/playlists/nope/tracks/a', { method: 'DELETE' })).status, 404);
  });

  it('POST /internal/events track.deleted removes the track everywhere', async () => {
    await api(base(), `/playlists/${enc('a/b c')}/tracks`, { method: 'POST', body: { trackId: 'a' } });
    const res = await api(svc.url, '/internal/events', { method: 'POST', body: { type: 'track.deleted', payload: { trackId: 'a' } } });
    assert.equal(res.status, 204);
    for (const p of (await api(base(), '/playlists')).body) assert.ok(!p.trackIds.includes('a'));
    const ignored = await api(svc.url, '/internal/events', { method: 'POST', body: { type: 'track.played', payload: { trackId: 'x' } } });
    assert.equal(ignored.status, 204);
    const bad = await api(svc.url, '/internal/events', { method: 'POST', body: { type: 'track.deleted', payload: {} } });
    assert.equal(bad.status, 400);
  });

  it('DELETE /playlists/:id deletes and persists', async () => {
    assert.equal((await api(base(), '/playlists/p1', { method: 'DELETE' })).status, 204);
    assert.equal((await api(base(), '/playlists/p1', { method: 'DELETE' })).status, 404);
    const reloaded = await serve(await createPlaylistApp({ dataDir: tmp.dir, gatewayUrl: sink.url }));
    try {
      const list = await api(`${reloaded.url}/api/v1`, '/playlists');
      assert.deepEqual(list.body.map((p: { id: string }) => p.id), ['a/b c']);
    } finally {
      await reloaded.close();
    }
  });
});
