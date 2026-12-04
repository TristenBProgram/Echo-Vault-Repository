/**
 * Tests the event bus (cross-cutting channel of the Layered + Event-Driven
 * architecture): typed delivery, unsubscribe, catch-all listeners, and that
 * one failing listener can't break the others.
 */
import { createEventBus } from '../events/bus';
import { logBusEvents, logger } from '../adapters/logger';

describe('event bus', () => {
  test('delivers a payload only to handlers of that event', () => {
    const bus = createEventBus();
    const played = jest.fn();
    const removed = jest.fn();
    bus.on('track.played', played);
    bus.on('track.removed', removed);

    bus.emit('track.played', { trackId: 'a' });

    expect(played).toHaveBeenCalledWith({ trackId: 'a' });
    expect(removed).not.toHaveBeenCalled();
  });

  test('calls handlers in subscription order and stops after unsubscribe', () => {
    const bus = createEventBus();
    const calls: string[] = [];
    const offFirst = bus.on('scan.completed', () => calls.push('first'));
    bus.on('scan.completed', () => calls.push('second'));

    bus.emit('scan.completed', { count: 1, found: 1, added: 1, skipped: 0, errors: 0 });
    offFirst();
    bus.emit('scan.completed', { count: 2, found: 2, added: 2, skipped: 0, errors: 0 });

    expect(calls).toEqual(['first', 'second', 'second']);
  });

  test('onAny receives every event with its name', () => {
    const bus = createEventBus();
    const any = jest.fn();
    const off = bus.onAny(any);

    bus.emit('playlist.changed', { playlistId: 'p', change: 'created' });
    bus.emit('playback.error', { trackId: 't', message: 'bad file' });
    off();
    bus.emit('track.played', { trackId: 'x' });

    expect(any.mock.calls).toEqual([
      ['playlist.changed', { playlistId: 'p', change: 'created' }],
      ['playback.error', { trackId: 't', message: 'bad file' }],
    ]);
  });

  test('a throwing handler does not stop the others', () => {
    const bus = createEventBus();
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const after = jest.fn();
    bus.on('track.played', () => { throw new Error('boom'); });
    bus.on('track.played', after);

    expect(() => bus.emit('track.played', { trackId: 'a' })).not.toThrow();
    expect(after).toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  test('separate buses are independent', () => {
    const a = createEventBus();
    const b = createEventBus();
    const handler = jest.fn();
    b.on('track.played', handler);
    a.emit('track.played', { trackId: 'a' });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('logger', () => {
  test('logs every bus event until stopped; playback errors as warnings', () => {
    const bus = createEventBus();
    const info = jest.spyOn(logger, 'info').mockImplementation(() => {});
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const stop = logBusEvents(bus);

    bus.emit('track.played', { trackId: 'a' });
    bus.emit('playback.error', { trackId: 'a', message: 'nope' });
    bus.emit('library.changed', { tracks: [], recentIds: ['a'] });
    stop();
    bus.emit('scan.completed', { count: 3, found: 3, added: 3, skipped: 0, errors: 0 });

    expect(info.mock.calls).toEqual([
      ['track.played', { trackId: 'a' }],
      ['library.changed', { tracks: 0, recents: 1 }],
    ]);
    expect(warn).toHaveBeenCalledWith('playback.error', { trackId: 'a', message: 'nope' });
    info.mockRestore();
    warn.mockRestore();
  });
});
