/**
 * CRASH REPORTER (Data & Platform adapter layer, cross-cutting).
 *
 * Catches errors nothing else caught and records them as `app.crash` through
 * the app logger, so crashes are counted against the Scan Device reliability
 * goal (99% monthly SLO) instead of disappearing.
 *
 * - Native (Android / iOS): wraps React Native's global `ErrorUtils` handler.
 *   The previous handler is always called afterwards, so React Native's own
 *   behaviour (red box in development, crash in production) is unchanged.
 * - Web: listens for `window` `error` and `unhandledrejection` events without
 *   cancelling them, so the browser console still shows them.
 *
 * Plug-in point for Firebase Crashlytics: call `setCrashSink(report => ...)`
 * with a function that forwards each report (e.g. to
 * `@react-native-firebase/crashlytics`'s `recordError`). Crashlytics is NOT
 * configured in this project: it needs a Firebase project
 * (google-services.json / GoogleService-Info.plist) and a development build,
 * because its native module is not in Expo Go. Until then reports go to the
 * logger only.
 *
 * Installed once from `src/app/_layout.tsx`.
 */
import { Platform } from 'react-native';
import { logger } from './logger';

/** One uncaught error, as handed to the logger and the crash sink. */
export type CrashReport = {
  message: string;
  stack?: string;
  /** True when React Native reports the error as fatal (the app is about to stop). */
  fatal: boolean;
  /** Which global hook caught it. */
  source: 'native' | 'window.error' | 'unhandledrejection';
};

/** Where crash reports are forwarded besides the logger (e.g. Crashlytics). */
export type CrashSink = (report: CrashReport) => void;

type NativeErrorHandler = (error: unknown, isFatal?: boolean) => void;

/** The parts of React Native's `ErrorUtils` global this module uses. */
export type ErrorUtilsLike = {
  getGlobalHandler(): NativeErrorHandler;
  setGlobalHandler(handler: NativeErrorHandler): void;
};

/** The parts of `window` this module uses on web. */
export type WindowLike = {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
};

/** Everything installCrashReporter touches, injectable for tests. */
export type CrashReporterEnvironment = {
  platform?: string;
  errorUtils?: ErrorUtilsLike;
  target?: WindowLike;
};

let sink: CrashSink | null = null;
let uninstallCurrent: (() => void) | null = null;

/** Sets (or clears, with null) the extra destination for crash reports. */
export function setCrashSink(next: CrashSink | null): void {
  sink = next;
}

/** Turns any thrown value into a message and stack that print well. */
function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
  if (typeof error === 'string') return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

/** Records one crash. Never throws: a failing reporter must not cause a second crash. */
export function reportCrash(error: unknown, fatal: boolean, source: CrashReport['source']): void {
  try {
    const report: CrashReport = { ...describe(error), fatal, source };
    logger.error('app.crash', report);
    sink?.(report);
  } catch {
    // Swallowed on purpose: there is nowhere safer to report a reporter failure.
  }
}

/**
 * Installs the global crash handlers for this platform. Safe to call more
 * than once (later calls reuse the first install). Returns a function that
 * removes the handlers and restores the previous native handler.
 */
export function installCrashReporter(env: CrashReporterEnvironment = {}): () => void {
  if (uninstallCurrent) return uninstallCurrent;

  const platform = env.platform ?? Platform.OS;
  let uninstall: () => void = () => {};

  if (platform === 'web') {
    const target = env.target ?? (typeof window !== 'undefined' ? window : undefined);
    if (target) {
      const onError = (event: { error?: unknown; message?: string }) =>
        reportCrash(event?.error ?? event?.message ?? 'Unknown error', false, 'window.error');
      const onRejection = (event: { reason?: unknown }) =>
        reportCrash(event?.reason ?? 'Unhandled promise rejection', false, 'unhandledrejection');
      target.addEventListener('error', onError);
      target.addEventListener('unhandledrejection', onRejection);
      uninstall = () => {
        target.removeEventListener('error', onError);
        target.removeEventListener('unhandledrejection', onRejection);
      };
    }
  } else {
    const errorUtils = env.errorUtils ?? (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
    if (errorUtils) {
      const previous = errorUtils.getGlobalHandler();
      errorUtils.setGlobalHandler((error, isFatal) => {
        reportCrash(error, !!isFatal, 'native');
        // Keep React Native's default behaviour (red box / crash) intact.
        previous?.(error, isFatal);
      });
      uninstall = () => errorUtils.setGlobalHandler(previous);
    }
  }

  uninstallCurrent = () => {
    uninstall();
    uninstallCurrent = null;
  };
  return uninstallCurrent;
}
