/**
 * Recommendation service - route layer.
 *
 * Architecture role: validates query strings and bodies and calls
 * `RecommendationService`. Also exposes `POST /internal/events` where the
 * gateway's bus delivers `track.deleted`.
 */
import { Router } from 'express';
import type { RecommendationMode } from '../shared/domain';
import { badRequest } from '../shared/errors';
import { asyncRoute } from '../shared/http';
import { parseId, queryInt, requireEnum, requireIdArray, requireObject, requireString } from '../shared/validation';
import type { FeedbackAction, RecommendationService } from './service';

const MODES: readonly RecommendationMode[] = ['personal', 'discover', 'liked'];
const ACTIONS: readonly FeedbackAction[] = ['like', 'hide', 'restore'];

/** Builds the public `/api/v1` router of the recommendation service. */
export function recommendationRoutes(service: RecommendationService): Router {
  const router = Router();

  // GET /recommendations?mode=personal|discover|liked&limit=20&variant=0[&previousFirstId=]
  // -> 200 [{ track, reason }] | 400 bad query | 502 library service unreachable
  router.get('/recommendations', asyncRoute(async (req, res) => {
    const mode = req.query.mode === undefined ? 'personal' : requireEnum(req.query as Record<string, unknown>, 'mode', MODES);
    const previous = req.query.previousFirstId;
    res.json(await service.recommend({
      mode,
      limit: queryInt(req.query.limit, 'limit', 20, 1, 200),
      variant: queryInt(req.query.variant, 'variant', 0, 0, 1_000_000),
      previousFirstId: previous === undefined ? undefined : parseId(previous, 'previousFirstId'),
    }));
  }));

  // GET /recommendations/preferences -> 200 { likedIds, hiddenIds }
  router.get('/recommendations/preferences', (_req, res) => {
    res.json(service.preferences());
  });

  // PUT /recommendations/preferences  body: { likedIds: string[], hiddenIds: string[] }
  // -> 200 normalised preferences (deduped; hidden wins over liked) | 400
  router.put('/recommendations/preferences', asyncRoute(async (req, res) => {
    const body = requireObject(req.body);
    res.json(await service.replacePreferences({
      likedIds: requireIdArray(body, 'likedIds'),
      hiddenIds: requireIdArray(body, 'hiddenIds'),
    }));
  }));

  // POST /recommendations/feedback  body: { trackId, action: 'like'|'hide'|'restore' }
  // -> 200 preferences | 400
  router.post('/recommendations/feedback', asyncRoute(async (req, res) => {
    const body = requireObject(req.body);
    res.json(await service.feedback(parseId(body.trackId, 'trackId'), requireEnum(body, 'action', ACTIONS)));
  }));

  return router;
}

/** Builds the internal router (mounted at `/internal`, never proxied by the gateway). */
export function recommendationEventRoutes(service: RecommendationService): Router {
  const router = Router();

  // POST /internal/events  body: { type, payload } -> 204
  // Handles `track.deleted` ({ trackId }); other types are acknowledged and ignored.
  router.post('/events', asyncRoute(async (req, res) => {
    const event = requireObject(req.body, 'event');
    const type = requireString(event, 'type', { max: 100 });
    if (type === 'track.deleted') {
      const payload = requireObject(event.payload, 'payload');
      if (payload.trackId === undefined) throw badRequest('payload.trackId is required');
      await service.handleTrackDeleted(parseId(payload.trackId, 'payload.trackId'));
    }
    res.status(204).end();
  }));

  return router;
}
