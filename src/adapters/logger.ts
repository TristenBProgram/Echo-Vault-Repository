/**
 * LOGGER (Data & Platform adapter layer, cross-cutting).
 *
 * A small structured logger: every entry is an event name plus a data object,
 * so logs are easy to filter (and easy to ship to a backend later). It also
 * subscribes to the event bus and logs every event, which gives a readable
 * trace of what the app did ("track.played", "scan.completed", ...).
 *
 * Info entries only print in development builds; warnings and errors always print.
 */
import { bus as appBus, type EventBus } from '../events/bus';

/** Extra details attached to a log entry. */
export type LogData = Record<string, unknown> | undefined;

/** Turns thrown values into something that prints well. */
function clean(data: LogData): LogData {
  if (!data) return data;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = value instanceof Error ? value.message : value;
  }
  return out;
}

/** True outside production bundles (`__DEV__` is undefined in some test setups). */
const isDev = typeof __DEV__ === 'undefined' ? true : __DEV__;

/** Structured logger: `logger.warn('scan.failed', { message })`. */
export const logger = {
  /** Routine news, e.g. a bus event. Printed in development only. */
  info(event: string, data?: LogData) {
    if (isDev) console.log(`[EchoVault] ${event}`, clean(data) ?? '');
  },
  /** Something went wrong but the app recovered (e.g. a scan failed). */
  warn(event: string, data?: LogData) {
    console.warn(`[EchoVault] ${event}`, clean(data) ?? '');
  },
  /** Something went wrong that the person will notice (e.g. changes not saved). */
  error(event: string, data?: LogData) {
    console.error(`[EchoVault] ${event}`, clean(data) ?? '');
  },
};

/**
 * Logs every event emitted on `bus` (the app bus by default). Errors reported
 * as events (`playback.error`) are logged as warnings, everything else as info.
 * Returns a function that stops logging.
 */
export function logBusEvents(bus: EventBus = appBus): () => void {
  return bus.onAny((event, payload) => {
    // Don't dump whole libraries into the log for state-transfer events.
    const data = event === 'library.changed'
      ? { tracks: (payload as { tracks: unknown[] }).tracks.length, recents: (payload as { recentIds: unknown[] }).recentIds.length }
      : (payload as Record<string, unknown>);
    if (event === 'playback.error') logger.warn(event, data);
    else logger.info(event, data);
  });
}
