/**
 * Playlist service - route layer.
 *
 * Architecture role: validates HTTP input and maps it to `PlaylistService`
 * calls. Also exposes `POST /internal/events`, where the gateway's event bus
 * delivers subscribed events (`track.deleted`).
 */
import { Router } from 'express';
import type { Playlist } from '../shared/domain';
import { badRequest } from '../shared/errors';
import { asyncRoute } from '../shared/http';
import { parseId, requireEnum, requireIdArray, requireNumber, requireObject, requireString } from '../shared/validation';
import { PLAYLIST_CATEGORIES, PLAYLIST_NAME_MAX, type PlaylistService } from './service';

/** Validates the full Playlist body of `PUT /playlists/:id`. */
function parsePlaylistBody(id: string, raw: unknown): Playlist {
  const body = requireObject(raw);
  if (parseId(body.id, 'id') !== id) throw badRequest('id in body must match the id in the path', 'id_mismatch');
  return {
    id,
    name: requireString(body, 'name', { max: PLAYLIST_NAME_MAX }),
    category: requireEnum(body, 'category', PLAYLIST_CATEGORIES),
    trackIds: requireIdArray(body, 'trackIds'),
    createdAt: requireNumber(body, 'createdAt', { min: 0 }),
    updatedAt: requireNumber(body, 'updatedAt', { min: 0 }),
  };
}

/** Builds the public `/api/v1` router of the playlist service. */
export function playlistRoutes(service: PlaylistService): Router {
  const router = Router();

  // GET /playlists -> 200 Playlist[]
  router.get('/playlists', (_req, res) => {
    res.json(service.list());
  });

  // PUT /playlists/:id  body: full Playlist (id must equal :id, name non-empty,
  // category valid) -> 201 created (Location) | 200 replaced | 400
  router.put('/playlists/:id', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    const { playlist, created } = await service.upsert(parsePlaylistBody(id, req.body));
    if (created) res.status(201).location(`/api/v1/playlists/${encodeURIComponent(id)}`);
    res.json(playlist);
  }));

  // GET /playlists/:id -> 200 Playlist | 404
  router.get('/playlists/:id', (req, res) => {
    res.json(service.get(parseId(req.params.id)));
  });

  // PATCH /playlists/:id  body: { name } -> 200 Playlist (renamed) | 400 | 404
  router.patch('/playlists/:id', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    const name = requireString(requireObject(req.body), 'name', { max: PLAYLIST_NAME_MAX });
    res.json(await service.rename(id, name));
  }));

  // DELETE /playlists/:id -> 204 | 404
  router.delete('/playlists/:id', asyncRoute(async (req, res) => {
    await service.delete(parseId(req.params.id));
    res.status(204).end();
  }));

  // POST /playlists/:id/tracks  body: { trackId } -> 200 Playlist (no duplicates) | 400 | 404
  router.post('/playlists/:id/tracks', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    const trackId = parseId(requireObject(req.body).trackId, 'trackId');
    res.json(await service.addTrack(id, trackId));
  }));

  // DELETE /playlists/:id/tracks/:trackId -> 200 Playlist | 404 (playlist missing)
  router.delete('/playlists/:id/tracks/:trackId', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await service.removeTrack(id, parseId(req.params.trackId, 'trackId')));
  }));

  return router;
}

/**
 * Builds the internal router (mounted at `/internal`, not under `/api/v1`, and
 * never proxied by the gateway).
 */
export function playlistEventRoutes(service: PlaylistService): Router {
  const router = Router();

  // POST /internal/events  body: { type, payload } -> 204
  // Handles `track.deleted` ({ trackId }); other types are acknowledged and ignored.
  router.post('/events', asyncRoute(async (req, res) => {
    const event = requireObject(req.body, 'event');
    const type = requireString(event, 'type', { max: 100 });
    if (type === 'track.deleted') {
      const payload = requireObject(event.payload, 'payload');
      await service.handleTrackDeleted(parseId(payload.trackId, 'payload.trackId'));
    }
    res.status(204).end();
  }));

  return router;
}
