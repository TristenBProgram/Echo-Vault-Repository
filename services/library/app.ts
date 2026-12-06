/**
 * Library service - composition root.
 *
 * Architecture role: wires the three layers (routes -> LibraryService /
 * ScanService -> LibraryStore), the approved music folders and the event
 * publisher into an Express app. Tests call
 * `createLibraryApp` directly with a temp data directory.
 */
import type { Express } from 'express';
import { createPublisher } from '../shared/events';
import { API_BASE, createBaseApp, finishApp, type ServiceOptions } from '../shared/http';
import { createLogger } from '../shared/logger';
import type { ScanLimits } from '../shared/domain';
import { resolveMusicRoots } from './musicRoots';
import { libraryRoutes } from './routes';
import { ScanService } from './scanService';
import { LibraryService, MAX_AUDIO_BYTES } from './service';
import { LibraryStore } from './store';

/** Library-specific options on top of the common ServiceOptions. */
export type LibraryAppOptions = ServiceOptions & {
  /** Upload limit; exists for tests. */
  maxAudioBytes?: number;
  /** Raw MUSIC_DIRS value (path-delimiter separated). Missing/empty disables scanning. */
  musicDirs?: string;
  /** Scanner limits; tests pass smaller ones to hit the boundaries. */
  scanLimits?: ScanLimits;
};

/** Builds the library service app. */
export async function createLibraryApp(options: LibraryAppOptions): Promise<Express> {
  const logger = options.logger ?? createLogger('library');
  const store = new LibraryStore(options.dataDir);
  const publish = createPublisher(options.gatewayUrl, logger);
  // Approved music folders are canonicalised once, here, before any request.
  const musicRoots = await resolveMusicRoots(options.musicDirs, logger);
  const service = new LibraryService(store, publish, options.maxAudioBytes ?? MAX_AUDIO_BYTES, { musicRoots, logger });
  const scans = new ScanService(store, publish, musicRoots, logger, { limits: options.scanLimits });
  const app = createBaseApp('library', logger);
  app.use(API_BASE, libraryRoutes(service, scans));
  return finishApp(app, logger);
}
