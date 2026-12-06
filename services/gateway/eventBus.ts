/**
 * API gateway - event bus.
 *
 * Architecture role: the event-driven half of the architecture. Services
 * publish domain events (`POST /internal/events { type, payload }`) without
 * knowing who listens; the bus looks up subscribers in `SUBSCRIPTIONS` and
 * delivers the event to each subscriber's `POST /internal/events`.
 *
 * Delivery is fire-and-forget: the publisher gets 202 as soon as the event is
 * accepted, deliveries run concurrently in the background, and failures are
 * logged (at-most-once delivery; good enough for this dev-scale system).
 */
import { describeError, type Logger } from '../shared/logger';
import { SUBSCRIPTIONS, type GatewayConfig } from './config';

const DELIVERY_TIMEOUT_MS = 5000;

export type BusEnvelope = { type: string; payload: unknown };

/**
 * Fans an accepted event out to its subscribers. Returns the subscriber names
 * immediately; the deliveries continue in the background.
 */
export function dispatchEvent(event: BusEnvelope, config: GatewayConfig, logger: Logger): string[] {
  const subscribers = SUBSCRIPTIONS[event.type] ?? [];
  logger.info('event', { type: event.type, payload: event.payload, subscribers });
  for (const name of subscribers) {
    const url = new URL('/internal/events', config.services[name]);
    // Not awaited on purpose: one slow subscriber must not delay the others or the publisher.
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    })
      .then(async res => {
        await res.body?.cancel();
        if (res.ok) logger.info('event delivered', { type: event.type, subscriber: name });
        else logger.warn('event delivery rejected', { type: event.type, subscriber: name, status: res.status });
      })
      .catch(error =>
        logger.warn('event delivery failed', { type: event.type, subscriber: name, error: describeError(error) }),
      );
  }
  return [...subscribers];
}
