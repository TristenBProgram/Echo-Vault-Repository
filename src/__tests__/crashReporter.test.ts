/**
 * Tests the crash reporter: uncaught errors on native (ErrorUtils) and web
 * (window error / unhandledrejection) are logged as `app.crash`, forwarded to
 * the crash sink (the Crashlytics plug-in point), and never swallowed.
 * Run: npx jest src/__tests__/crashReporter.test.ts
 */
import { logger } from '../adapters/logger';
import { installCrashReporter, setCrashSink, type ErrorUtilsLike } from '../adapters/crashReporter';

jest.mock('../adapters/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

/** A fake ErrorUtils with a default handler, like React Native's. */
function fakeErrorUtils() {
  const original = jest.fn();
  let handler: (error: unknown, isFatal?: boolean) => void = original;
  const utils: ErrorUtilsLike = {
    getGlobalHandler: () => handler,
    setGlobalHandler: next => { handler = next; },
  };
  return { utils, original, fire: (error: unknown, fatal?: boolean) => handler(error, fatal), current: () => handler };
}

/** A fake window that records listeners. */
function fakeWindow() {
  const listeners = new Map<string, Set<(event: any) => void>>();
  return {
    addEventListener: (type: string, fn: (event: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: any) => void) => { listeners.get(type)?.delete(fn); },
    dispatch: (type: string, event: object) => listeners.get(type)?.forEach(fn => fn(event)),
    count: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
  setCrashSink(null);
  jest.clearAllMocks();
});

describe('native (ErrorUtils)', () => {
  it('logs app.crash and still calls the previous handler', () => {
    const native = fakeErrorUtils();
    uninstall = installCrashReporter({ platform: 'android', errorUtils: native.utils });
    const error = new Error('render exploded');
    native.fire(error, true);

    expect(logger.error).toHaveBeenCalledWith('app.crash', expect.objectContaining({
      message: 'render exploded', fatal: true, source: 'native',
    }));
    expect(native.original).toHaveBeenCalledWith(error, true);
  });

  it('forwards reports to the crash sink (Crashlytics plug-in point)', () => {
    const native = fakeErrorUtils();
    const sink = jest.fn();
    setCrashSink(sink);
    uninstall = installCrashReporter({ platform: 'ios', errorUtils: native.utils });
    native.fire('plain string', false);
    expect(sink).toHaveBeenCalledWith({ message: 'plain string', fatal: false, source: 'native' });
  });

  it('a throwing sink never stops the previous handler', () => {
    const native = fakeErrorUtils();
    setCrashSink(() => { throw new Error('sink down'); });
    uninstall = installCrashReporter({ platform: 'android', errorUtils: native.utils });
    expect(() => native.fire(new Error('x'), true)).not.toThrow();
    expect(native.original).toHaveBeenCalled();
  });

  it('installs once and restores the previous handler on uninstall', () => {
    const native = fakeErrorUtils();
    const first = installCrashReporter({ platform: 'android', errorUtils: native.utils });
    const second = installCrashReporter({ platform: 'android', errorUtils: native.utils });
    expect(second).toBe(first);
    first();
    expect(native.current()).toBe(native.original);
  });
});

describe('web (window)', () => {
  it('logs uncaught errors and unhandled rejections', () => {
    const win = fakeWindow();
    uninstall = installCrashReporter({ platform: 'web', target: win });
    win.dispatch('error', { error: new Error('click handler failed') });
    win.dispatch('unhandledrejection', { reason: new Error('fetch rejected') });
    win.dispatch('error', { message: 'Script error.' });

    expect(logger.error).toHaveBeenCalledWith('app.crash', expect.objectContaining({ message: 'click handler failed', source: 'window.error' }));
    expect(logger.error).toHaveBeenCalledWith('app.crash', expect.objectContaining({ message: 'fetch rejected', source: 'unhandledrejection' }));
    expect(logger.error).toHaveBeenCalledWith('app.crash', expect.objectContaining({ message: 'Script error.', fatal: false }));
  });

  it('removes its listeners on uninstall', () => {
    const win = fakeWindow();
    const stop = installCrashReporter({ platform: 'web', target: win });
    expect(win.count('error')).toBe(1);
    stop();
    expect(win.count('error')).toBe(0);
    expect(win.count('unhandledrejection')).toBe(0);
  });
});
