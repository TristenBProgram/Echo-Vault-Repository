/**
 * Library service - route layer.
 *
 * Architecture role: translates HTTP into calls on `LibraryService`. Each
 * handler validates path params / bodies with the shared validators, calls the
 * service logic, and shapes the response. No business rules live here.
 */
import { Router, type Request } from 'express';
import type { Track } from '../shared/domain';
import { badRequest, HttpError } from '../shared/errors';
import { asyncRoute } from '../shared/http';
import {
  optionalString,
  parseId,
  requireEnum,
  requireNumber,
  requireObject,
  requireString,
} from '../shared/validation';
import type { ScanService } from './scanService';
import { audioUri, type LibraryService, type TrackInput, type TrackPatch } from './service';

const SOURCES: readonly Track['source'][] = ['device', 'imported'];
const TEXT_MAX = 500;
const URI_MAX = 4096;

/** Validates the full Track body of `PUT /tracks/:id`. */
function parseTrackBody(id: string, raw: unknown): TrackInput {
  const body = requireObject(raw);
  const bodyId = parseId(body.id, 'id');
  if (bodyId !== id) throw badRequest('id in body must match the id in the path', 'id_mismatch');
  return {
    id,
    uri: optionalString(body, 'uri', { max: URI_MAX }),
    fileName: optionalString(body, 'fileName', { max: TEXT_MAX }),
    title: requireString(body, 'title', { max: TEXT_MAX }),
    artist: requireString(body, 'artist', { max: TEXT_MAX }),
    duration: requireNumber(body, 'duration', { min: 0 }),
    addedAt: requireNumber(body, 'addedAt', { min: 0 }),
    source: requireEnum(body, 'source', SOURCES),
  };
}

/** Validates the partial body of `PATCH /tracks/:id`. */
function parseTrackPatch(raw: unknown): TrackPatch {
  const body = requireObject(raw);
  const patch: TrackPatch = {};
  if (body.title !== undefined) patch.title = requireString(body, 'title', { max: TEXT_MAX });
  if (body.artist !== undefined) patch.artist = requireString(body, 'artist', { max: TEXT_MAX });
  if (body.duration !== undefined) patch.duration = requireNumber(body, 'duration', { min: 0 });
  if (Object.keys(patch).length === 0) throw badRequest('Provide at least one of: title, artist, duration');
  return patch;
}

/**
 * Accepts audio/* plus application/octet-stream (what some browsers send for
 * files with unknown types). Anything else is a 415.
 */
function parseAudioContentType(req: Request): string {
  const header = req.headers['content-type'];
  const type = header?.split(';')[0].trim().toLowerCase();
  if (!type || !(/^audio\/[a-z0-9.+-]+$/.test(type) || type === 'application/octet-stream')) {
    throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be an audio/* type');
  }
  return header!.trim().slice(0, 200);
}

/**
 * Validates the body of `POST /scans`: `{}` / no body scans every approved
 * folder; `directory`, when present, must be a non-empty string (the scanner
 * then checks it is an absolute folder inside an approved root).
 */
function parseScanBody(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  const body = requireObject(raw);
  if (!('directory' in body)) return undefined;
  const directory = body.directory;
  if (typeof directory !== 'string' || directory.trim() === '') {
    throw badRequest('directory must be a non-empty absolute folder path', 'invalid_path');
  }
  if (directory.length > URI_MAX) throw badRequest(`directory must be at most ${URI_MAX} characters`, 'invalid_path');
  return directory;
}

/** Builds the `/api/v1` router of the library service. */
export function libraryRoutes(service: LibraryService, scans: ScanService): Router {
  const router = Router();

  // GET /tracks -> 200 Track[] (newest addedAt first)
  router.get('/tracks', (_req, res) => {
    res.json(service.listTracks());
  });

  // PUT /tracks/:id  body: Track metadata (id must equal :id)
  // -> 201 Track (created, with Location) | 200 Track (replaced) | 400 validation
  router.put('/tracks/:id', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    const { track, created } = await service.upsertTrack(parseTrackBody(id, req.body));
    if (created) res.status(201).location(`/api/v1/tracks/${encodeURIComponent(id)}`);
    res.json(track);
  }));

  // GET /tracks/:id -> 200 Track | 404
  router.get('/tracks/:id', (req, res) => {
    res.json(service.getTrack(parseId(req.params.id)));
  });

  // PATCH /tracks/:id  body: { title?, artist?, duration? } -> 200 Track | 400 | 404
  router.patch('/tracks/:id', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await service.patchTrack(id, parseTrackPatch(req.body)));
  }));

  // DELETE /tracks/:id -> 204 (audio + recents removed, `track.deleted` published) | 404
  router.delete('/tracks/:id', asyncRoute(async (req, res) => {
    await service.deleteTrack(parseId(req.params.id));
    res.status(204).end();
  }));

  // PUT /tracks/:id/audio  raw body, Content-Type audio/* (max 200 MB)
  // -> 204 | 400 empty | 404 unknown track | 413 too large | 415 not audio
  router.put('/tracks/:id/audio', asyncRoute(async (req, res) => {
    const id = parseId(req.params.id);
    const contentType = parseAudioContentType(req);
    const length = req.headers['content-length'];
    const declared = length === undefined ? undefined : Number(length);
    await service.saveAudio(id, contentType, req, Number.isFinite(declared) ? declared : undefined);
    res.status(204).set('Content-Location', audioUri(id)).end();
  }));

  // GET /tracks/:id/audio  optional `Range: bytes=a-b`
  // -> 200 full file | 206 partial (Content-Range) | 416 bad range | 404 no audio
  router.get('/tracks/:id/audio', asyncRoute(async (req, res) => {
    const audio = await service.openAudio(parseId(req.params.id), req.headers.range);
    res.status(audio.status).set(audio.headers);
    // Stream from disk; if the client goes away, stop reading the file.
    audio.stream.on('error', () => res.destroy());
    res.on('close', () => audio.stream.destroy());
    audio.stream.pipe(res);
  }));

  // POST /tracks/:id/plays -> 204 (recents updated, `track.played` published) | 404
  router.post('/tracks/:id/plays', asyncRoute(async (req, res) => {
    await service.recordPlay(parseId(req.params.id));
    res.status(204).end();
  }));

  // POST /scans  body: { directory?: string } (default: every approved music folder)
  // -> 200 report { found, added, skipped[], errors[], foldersVisited, durationMs }
  //  | 400 invalid_path | 403 restricted | 404 not_found | 409 scan_in_progress | 503 scanning_disabled
  router.post('/scans', asyncRoute(async (req, res) => {
    res.json(await scans.scan(parseScanBody(req.body)));
  }));

  // GET /scans/latest -> 200 last report (persisted) | 404 no_scan
  router.get('/scans/latest', (_req, res) => {
    res.json(scans.latest());
  });

  // GET /recents -> 200 string[] (track ids, newest first)
  router.get('/recents', (_req, res) => {
    res.json(service.recents());
  });

  return router;
}
