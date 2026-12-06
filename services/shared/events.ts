/**
 * Event publisher: how a service announces "news" to the rest of the system.
 *
 * Architecture role: services never call each other to report side effects.
 * Instead they POST `{ type, payload }` to the API gateway's event bus
 * (`POST /internal/events` on `GATEWAY_URL`), which fans the event out to the
 * subscribed services. Publishing is fire-and-forget: a slow or dead gateway
 * only produces a warning log and never fails (or delays) the request that
 * caused the event.
 */
import { describeError, type Logger } from './logger';

/** Event types used in the system, and their payloads. */
export type EventMap = {
  /** Library: a track (and its audio) was removed. */
  'track.deleted': { trackId: string };
  /** Library: a track was played (recents changed). */
  'track.played': { trackId: string };
  /** Playlist: a playlist was created, changed or deleted. */
  'playlist.changed': { playlistId: string; change: 'upserted' | 'renamed' | 'tracks' | 'deleted' };
  /** Library: a scan of the music folders finished (counts only; no paths). */
  'scan.completed': { found: number; added: number; skipped: number; errors: number };
};

export type EventType = keyof EventMap;

/** The envelope that travels over the bus. */
export type BusEvent<K extends EventType = EventType> = { type: K; payload: EventMap[K] };

export type Publisher = <K extends EventType>(type: K, payload: EventMap[K]) => void;

/** How long a publish may take before it is abandoned. */
const PUBLISH_TIMEOUT_MS = 3000;

/**
 * Creates a publisher bound to the gateway's event bus.
 * The returned function never throws and returns immediately.
 */
export function createPublisher(gatewayUrl: string, logger: Logger): Publisher {
  return (type, payload) => {
    const url = new URL('/internal/events', gatewayUrl);
    // Deliberately not awaited: the caller's response must not depend on the bus.
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, payload }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    })
      .then(async res => {
        await res.body?.cancel();
        if (!res.ok) logger.warn('event publish rejected', { type, status: res.status });
      })
      .catch(error => logger.warn('event publish failed', { type, error: describeError(error) }));
  };
}
