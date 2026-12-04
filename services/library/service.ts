/**
 * Library service - service logic layer.
 *
 * Architecture role: business rules for tracks, audio and recents. It sits
 * between the route layer (which validates HTTP input) and the store (which
 * persists). It applies the app's own rules (`addRecent`, `MAX_RECENTS`) and
 * publishes `track.deleted` / `track.played` events to the gateway's bus so
 * other services can react without the library knowing who they are.
 *
 * Audio comes from one of two places: an upload (stored by the service under
 * a hashed name) or a file found by scanning an approved music folder (left
 * where it is; see scanService.ts). Scanned files are re-validated on EVERY
 * read (CWE-59): still their own real path, still inside an approved folder,
 * opened with O_NOFOLLOW, and still the inode the scan accepted.
 */
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { addRecent, MAX_RECENTS, type Track } from '../shared/domain';
import { badRequest, HttpError, notFound, payloadTooLarge } from '../shared/errors';
import type { Publisher } from '../shared/events';
import { API_BASE } from '../shared/http';
import type { Logger } from '../shared/logger';
import { openScannedFile } from './nodeFileSystem';
import { parseRange } from './range';
import type { LibraryStore } from './store';

/** Default upload limit from the contract: 200 MB. */
export const MAX_AUDIO_BYTES = 200 * 1024 * 1024;

/** Track metadata accepted by `PUT /tracks/:id` (the server may override `uri`). */
export type TrackInput = Omit<Track, 'uri'> & { uri?: string };

/** Fields `PATCH /tracks/:id` may change. */
export type TrackPatch = Partial<Pick<Track, 'title' | 'artist' | 'duration'>>;

/** What a GET of the audio resolves to: headers, status and a byte stream. */
export type AudioResponse = {
  status: 200 | 206;
  headers: Record<string, string>;
  stream: ReadStream;
};

/**
 * A 413 that also closes the connection: the rest of the oversized body is
 * never read, so the socket can't be reused for another request.
 */
function tooLargeAndClose(message: string): HttpError {
  const error = payloadTooLarge(message);
  return new HttpError(error.status, error.code, error.message, { Connection: 'close' });
}

/** fs error codes that mean "the file changed into something we must not read" (logged as [security]). */
const TAMPER_CODES: ReadonlySet<string> = new Set(['ELOOP', 'ESTALE', 'EACCES', 'EINVAL', 'EPERM']);

/** Extra dependencies of the service (all optional for tests that don't scan). */
export type LibraryServiceOptions = {
  /** Canonical approved music folders; scanned audio is only served from inside them. */
  musicRoots?: readonly string[];
  logger?: Logger;
};

/** The public URL path of a track's uploaded audio. */
export function audioUri(id: string): string {
  return `${API_BASE}/tracks/${encodeURIComponent(id)}/audio`;
}

/** Business logic of the library service. */
export class LibraryService {
  constructor(
    private readonly store: LibraryStore,
    private readonly publish: Publisher,
    private readonly maxAudioBytes = MAX_AUDIO_BYTES,
    private readonly options: LibraryServiceOptions = {},
  ) {}

  /** All tracks, newest `addedAt` first (ties broken by id for stability). */
  listTracks(): Track[] {
    return this.store.listTracks().sort((a, b) => b.addedAt - a.addedAt || a.id.localeCompare(b.id));
  }

  /** One track, or a 404. */
  getTrack(id: string): Track {
    const track = this.store.getTrack(id);
    if (!track) throw notFound(`Track ${JSON.stringify(id)} not found`);
    return track;
  }

  /**
   * Creates or replaces a track's metadata. When audio was uploaded the
   * server-side `uri` wins, so clients can't point a stored track elsewhere.
   */
  async upsertTrack(input: TrackInput): Promise<{ track: Track; created: boolean }> {
    const created = !this.store.getTrack(input.id);
    const hasAudio = !!this.store.getAudio(input.id);
    // A scanned track's audio location is owned by the server: clients may
    // rename it or teach it a duration, but never re-point or re-label it.
    const scanned = !!this.store.getScanned(input.id);
    const track: Track = {
      id: input.id,
      uri: hasAudio || scanned || !input.uri ? audioUri(input.id) : input.uri,
      ...(input.fileName !== undefined ? { fileName: input.fileName } : {}),
      title: input.title,
      artist: input.artist,
      duration: input.duration,
      addedAt: input.addedAt,
      source: scanned ? 'device' : input.source,
    };
    this.store.setTrack(track);
    await this.store.save();
    return { track, created };
  }

  /** Updates title/artist/duration of an existing track. */
  async patchTrack(id: string, patch: TrackPatch): Promise<Track> {
    const track = { ...this.getTrack(id), ...patch };
    this.store.setTrack(track);
    await this.store.save();
    return track;
  }

  /**
   * Deletes a track, its audio and its recents entry, then publishes
   * `track.deleted` so playlists and preferences drop the id too.
   * For a scanned track only the library entry goes: the user's file in the
   * music folder is never deleted (the service only ever opens it read-only).
   */
  async deleteTrack(id: string): Promise<void> {
    this.getTrack(id);
    this.store.deleteTrack(id);
    this.store.recents = this.store.recents.filter(recent => recent !== id);
    this.store.forgetScanned(id);
    await this.store.deleteAudio(id);
    await this.store.save();
    this.publish('track.deleted', { trackId: id });
  }

  /**
   * Streams an upload to disk and attaches it to the track.
   *
   * The body is written to a temp file first and renamed into place only when
   * complete, so a failed or aborted upload never replaces good audio. Size is
   * enforced twice: up front from Content-Length, and while streaming (for
   * chunked uploads that have no Content-Length).
   */
  async saveAudio(id: string, contentType: string, body: Readable, declaredLength?: number): Promise<void> {
    const track = this.getTrack(id);
    if (this.store.getScanned(id)) {
      throw new HttpError(409, 'scanned_track', 'This track was found by a scan; its audio is read from the music folder');
    }
    const limitMessage = `Audio must be at most ${this.maxAudioBytes} bytes`;
    if (declaredLength !== undefined && declaredLength > this.maxAudioBytes) throw tooLargeAndClose(limitMessage);

    const temp = this.store.tempAudioPath();
    let size = 0;
    const max = this.maxAudioBytes;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        // Failing the transform aborts the write and stops filling the disk.
        if (size > max) callback(tooLargeAndClose(limitMessage));
        else callback(null, chunk);
      },
    });
    // The request is piped in manually instead of being handed to pipeline():
    // pipeline would destroy the request (and its socket) on error, and the
    // client would see a connection reset instead of our 413 JSON. A client
    // that disconnects mid-upload must still fail the write, hence 'close'.
    const written = pipeline(counter, createWriteStream(temp, { flags: 'wx', mode: 0o600 }));
    body.on('error', error => counter.destroy(error));
    body.on('close', () => {
      if (!body.readableEnded) counter.destroy(new Error('Upload aborted by client'));
    });
    body.pipe(counter);
    try {
      await written;
      if (size === 0) throw badRequest('Audio body must not be empty', 'empty_body');
      const fileName = this.store.audioFileName(id);
      // Atomic replace: readers see either the old file or the complete new one.
      await rename(temp, this.store.audioPath(fileName));
      this.store.setAudio({ trackId: id, contentType, size, file: fileName });
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
    this.store.setTrack({ ...track, uri: audioUri(id) });
    await this.store.save();
  }

  /**
   * Opens a track's audio for reading, honouring a single `Range` request.
   * Returns 206 + Content-Range for ranges, 200 for the whole file, and
   * throws 416 (with `Content-Range: bytes * /size`) for bad ranges.
   */
  async openAudio(id: string, rangeHeader: string | undefined): Promise<AudioResponse> {
    this.getTrack(id);
    if (this.store.getScanned(id)) return this.openScannedAudio(id, rangeHeader);
    const record = this.store.getAudio(id);
    if (!record) throw notFound(`Track ${JSON.stringify(id)} has no uploaded audio`, 'audio_not_found');
    const file = this.store.audioPath(record.file);
    // Trust the file system over the stored size in case they ever disagree.
    const { size } = await stat(file);
    const headers: Record<string, string> = {
      'Content-Type': record.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    };
    const range = parseRange(rangeHeader, size);
    if (range.kind === 'unsatisfiable') {
      throw new HttpError(416, 'range_not_satisfiable', `Range ${JSON.stringify(rangeHeader)} is not satisfiable for ${size} bytes`, {
        'Content-Range': `bytes */${size}`,
        'Accept-Ranges': 'bytes',
      });
    }
    if (range.kind === 'partial') {
      return {
        status: 206,
        headers: {
          ...headers,
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Content-Length': String(range.end - range.start + 1),
        },
        // `end` is inclusive for createReadStream, matching HTTP ranges.
        stream: createReadStream(file, { start: range.start, end: range.end }),
      };
    }
    return { status: 200, headers: { ...headers, 'Content-Length': String(size) }, stream: createReadStream(file) };
  }

  /**
   * Streams a scanned track straight from the music folder, re-validating the
   * file first (see nodeFileSystem.openScannedFile). Anything suspicious is a
   * plain 404 for the client and a `[security]` line in the log.
   */
  private async openScannedAudio(id: string, rangeHeader: string | undefined): Promise<AudioResponse> {
    const record = this.store.getScanned(id)!;
    let handle: FileHandle;
    let size: number;
    try {
      ({ handle, size } = await openScannedFile(record.path, record.fileId, this.options.musicRoots ?? []));
    } catch (error) {
      const code = (error as { code?: string }).code ?? 'UNKNOWN';
      const log = this.options.logger;
      if (TAMPER_CODES.has(code)) log?.warn('[security] Refused to stream a scanned file that changed or left the music folders', { trackId: id, code });
      else log?.warn('scanned audio unavailable', { trackId: id, code });
      throw notFound('Audio for this track is no longer available; scan the music folder again', 'audio_not_found');
    }
    const headers: Record<string, string> = {
      'Content-Type': record.contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    };
    const range = parseRange(rangeHeader, size);
    if (range.kind === 'unsatisfiable') {
      await handle.close();
      throw new HttpError(416, 'range_not_satisfiable', `Range ${JSON.stringify(rangeHeader)} is not satisfiable for ${size} bytes`, {
        'Content-Range': `bytes */${size}`,
        'Accept-Ranges': 'bytes',
      });
    }
    // Reads go through the verified handle (never the path again), so the bytes
    // served are from the inode that was checked. The stream closes the handle.
    if (range.kind === 'partial') {
      return {
        status: 206,
        headers: {
          ...headers,
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Content-Length': String(range.end - range.start + 1),
        },
        stream: handle.createReadStream({ start: range.start, end: range.end }),
      };
    }
    return { status: 200, headers: { ...headers, 'Content-Length': String(size) }, stream: handle.createReadStream() };
  }

  /** Records a play with the app's `addRecent` rule and publishes `track.played`. */
  async recordPlay(id: string): Promise<void> {
    this.getTrack(id);
    this.store.recents = addRecent(this.store.recents, id, MAX_RECENTS);
    await this.store.save();
    this.publish('track.played', { trackId: id });
  }

  /** Recently played track ids, newest first. */
  recents(): string[] {
    return [...this.store.recents];
  }
}
