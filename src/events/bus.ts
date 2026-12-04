/**
 * EVENT BUS (cross-cutting channel of the Layered + Event-Driven architecture).
 *
 * Layers only call DOWN (screens -> stores -> domain/adapters). When something
 * happens that other parts of the app care about ("news"), the layer that knows
 * about it emits an event here instead of calling the interested store. This
 * keeps the stores independent: the PlayerStore never imports the LibraryStore,
 * it just announces `track.played` and whoever cares reacts.
 *
 * It is a tiny, typed, synchronous, in-process pub/sub. Handlers run in the
 * order they subscribed, during `emit`. A throwing handler is reported and does
 * not stop the other handlers.
 *
 * Events (payloads in `AppEvents`):
 * - `track.played`           the player started a song                 (PlayerStore -> LibraryStore)
 * - `scan.completed`         a device or folder scan finished successfully (LibraryStore -> Logger)
 *                            Payload { count, found, added, skipped, errors }:
 *                              count   tracks the scan returned (kept for older listeners)
 *                              found   files the scan looked at
 *                              added   songs that were new to the library
 *                              skipped files deliberately left out (wrong type, too short, unsafe path...)
 *                              errors  files that could not be read or saved
 * - `playlist.changed`       a playlist was created/renamed/deleted/edited (PlaylistStore -> Logger)
 * - `playback.error`         a song failed to start or play            (PlayerStore -> Logger)
 *
 * Extra events added for this app (beyond the original four):
 * - `track.removed`          a song left the library; PlaylistStore and RecsStore
 *                            drop it from playlists and likes/hides.   (LibraryStore -> PlaylistStore, RecsStore)
 * - `track.durationLearned`  the player found a song's real length (imported
 *                            files start at 0); LibraryStore stores it. (PlayerStore -> LibraryStore)
 * - `library.changed`        the library's songs or play history changed. Carries
 *                            the new lists (event-carried state transfer) so
 *                            RecsStore and PlaylistStore can recompute without
 *                            reading the LibraryStore.                 (LibraryStore -> RecsStore, PlaylistStore)
 */
import type { Track } from '../types';

/** Every event the app can emit, mapped to its payload. */
export type AppEvents = {
  'track.played': { trackId: string };
  'scan.completed': { count: number; found: number; added: number; skipped: number; errors: number };
  'playlist.changed': { playlistId: string; change: 'created' | 'renamed' | 'deleted' | 'tracks' };
  'playback.error': { trackId: string; message: string };
  'track.removed': { trackId: string };
  'track.durationLearned': { trackId: string; seconds: number };
  'library.changed': { tracks: Track[]; recentIds: string[] };
};

/** Name of any app event. */
export type AppEventName = keyof AppEvents;

/** A handler for one specific event. */
export type EventHandler<K extends AppEventName> = (payload: AppEvents[K]) => void;

/** A handler that receives every event (used by the logger). */
export type AnyEventHandler = <K extends AppEventName>(event: K, payload: AppEvents[K]) => void;

/** Typed publish/subscribe channel. */
export interface EventBus {
  /** Delivers `payload` to every handler subscribed to `event`, then to every `onAny` handler. */
  emit<K extends AppEventName>(event: K, payload: AppEvents[K]): void;
  /** Subscribes to one event. Returns a function that unsubscribes. */
  on<K extends AppEventName>(event: K, handler: EventHandler<K>): () => void;
  /** Subscribes to every event. Returns a function that unsubscribes. */
  onAny(handler: AnyEventHandler): () => void;
}

/** Creates an independent bus. The app uses the shared `bus` below; tests may make their own. */
export function createEventBus(): EventBus {
  const handlers = new Map<AppEventName, Set<(payload: unknown) => void>>();
  const anyHandlers = new Set<AnyEventHandler>();

  // One bad listener must not break the emitter or the other listeners.
  const safely = (run: () => void, event: AppEventName) => {
    try {
      run();
    } catch (e) {
      console.error(`[bus] handler for "${event}" threw`, e);
    }
  };

  return {
    emit(event, payload) {
      // Copy before iterating so handlers may unsubscribe while being called.
      for (const handler of [...(handlers.get(event) ?? [])]) safely(() => handler(payload), event);
      for (const handler of [...anyHandlers]) safely(() => handler(event, payload), event);
    },
    on(event, handler) {
      const set = handlers.get(event) ?? new Set();
      const entry = handler as (payload: unknown) => void;
      set.add(entry);
      handlers.set(event, set);
      return () => {
        set.delete(entry);
      };
    },
    onAny(handler) {
      anyHandlers.add(handler);
      return () => {
        anyHandlers.delete(handler);
      };
    },
  };
}

/** The app-wide bus shared by all stores and the logger. */
export const bus: EventBus = createEventBus();
