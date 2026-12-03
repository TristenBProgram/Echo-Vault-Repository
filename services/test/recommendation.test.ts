/**
 * Recommendation service tests: recommendations computed from a real library
 * service over REST, preferences, feedback, the `track.deleted` subscription,
 * and 502 when the library is down.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createLibraryApp } from '../library/app';
import { createRecommendationApp } from '../recommendation/app';
import type { Running } from '../shared/http';
import { api, serve, tempDir, trackBody } from './helpers';

describe('recommendation service', () => {
  let lib: Running;
  let rec: Running;
  const dirs: ReturnType<typeof tempDir>[] = [];
  const base = () => `${rec.url}/api/v1`;

  before(async () => {
    dirs.push(tempDir('rec-lib'), tempDir('rec'));
    lib = await serve(await createLibraryApp({ dataDir: dirs[0].dir, gatewayUrl: 'http://127.0.0.1:9' }));
    rec = await serve(await createRecommendationApp({ dataDir: dirs[1].dir, gatewayUrl: 'http://127.0.0.1:9', libraryUrl: lib.url }));
    const libBase = `${lib.url}/api/v1`;
    await api(libBase, '/tracks/a1', { method: 'PUT', body: trackBody('a1', { artist: 'Alpha', addedAt: 1 }) });
    await api(libBase, '/tracks/a2', { method: 'PUT', body: trackBody('a2', { artist: 'Alpha', addedAt: 2 }) });
    await api(libBase, '/tracks/b1', { method: 'PUT', body: trackBody('b1', { artist: 'Beta', addedAt: 3 }) });
    await api(libBase, '/tracks/a1/plays', { method: 'POST' });
  });
  after(async () => {
    await rec.close();
    await lib.close();
    for (const dir of dirs) dir.cleanup();
  });

  it('GET /health answers ok', async () => {
    assert.equal((await api(base(), '/health')).body.status, 'ok');
  });

  it('GET /recommendations uses library tracks and recents', async () => {
    const res = await api(base(), '/recommendations');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 3);
    // Recent artist interest promotes the unplayed Alpha song first.
    assert.equal(res.body[0].track.id, 'a2');
    assert.equal(res.body[0].reason, 'More from Alpha');
    const discover = await api(base(), '/recommendations?mode=discover&limit=10&variant=3');
    assert.ok(discover.body.every((r: { track: { id: string } }) => r.track.id !== 'a1'));
    const limited = await api(base(), '/recommendations?limit=1');
    assert.equal(limited.body.length, 1);
  });

  it('GET /recommendations validates the query', async () => {
    for (const query of ['mode=random', 'limit=0', 'limit=abc', 'variant=-1', 'limit=1&limit=2']) {
      const res = await api(base(), `/recommendations?${query}`);
      assert.equal(res.status, 400, query);
      assert.equal(res.body.error.code, 'validation_error');
    }
  });

  it('preferences: GET, PUT (normalized), feedback', async () => {
    assert.deepEqual((await api(base(), '/recommendations/preferences')).body, { likedIds: [], hiddenIds: [] });
    const put = await api(base(), '/recommendations/preferences', { method: 'PUT', body: { likedIds: ['b1', 'b1', 'a2'], hiddenIds: ['a2'] } });
    assert.equal(put.status, 200);
    assert.deepEqual(put.body, { likedIds: ['b1'], hiddenIds: ['a2'] });
    assert.equal((await api(base(), '/recommendations/preferences', { method: 'PUT', body: { likedIds: [] } })).status, 400);
    assert.equal((await api(base(), '/recommendations/preferences', { method: 'PUT', body: { likedIds: [1], hiddenIds: [] } })).status, 400);

    const liked = await api(base(), '/recommendations?mode=liked');
    assert.deepEqual(liked.body.map((r: { track: { id: string } }) => r.track.id), ['b1']);
    assert.equal(liked.body[0].reason, 'A song you liked');

    const restore = await api(base(), '/recommendations/feedback', { method: 'POST', body: { trackId: 'a2', action: 'restore' } });
    assert.deepEqual(restore.body, { likedIds: ['b1'], hiddenIds: [] });
    const like = await api(base(), '/recommendations/feedback', { method: 'POST', body: { trackId: 'a1', action: 'like' } });
    assert.deepEqual(like.body, { likedIds: ['b1', 'a1'], hiddenIds: [] });
    const hide = await api(base(), '/recommendations/feedback', { method: 'POST', body: { trackId: 'a1', action: 'hide' } });
    assert.deepEqual(hide.body, { likedIds: ['b1'], hiddenIds: ['a1'] });
    assert.equal((await api(base(), '/recommendations/feedback', { method: 'POST', body: { trackId: 'a1', action: 'love' } })).status, 400);
    assert.equal((await api(base(), '/recommendations/feedback', { method: 'POST', body: { action: 'like' } })).status, 400);
  });

  it('POST /internal/events track.deleted drops the id from preferences', async () => {
    const res = await api(rec.url, '/internal/events', { method: 'POST', body: { type: 'track.deleted', payload: { trackId: 'b1' } } });
    assert.equal(res.status, 204);
    assert.deepEqual((await api(base(), '/recommendations/preferences')).body, { likedIds: [], hiddenIds: ['a1'] });
  });

  it('answers 502 when the library service is down', async () => {
    const dir = tempDir('rec-orphan');
    const orphan = await serve(await createRecommendationApp({ dataDir: dir.dir, gatewayUrl: 'http://127.0.0.1:9', libraryUrl: 'http://127.0.0.1:9' }));
    try {
      const res = await api(`${orphan.url}/api/v1`, '/recommendations');
      assert.equal(res.status, 502);
      assert.equal(res.body.error.code, 'upstream_unavailable');
    } finally {
      await orphan.close();
      dir.cleanup();
    }
  });
});
