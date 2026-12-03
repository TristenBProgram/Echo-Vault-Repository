/**
 * Library service - composition root.
 *
 * Architecture role: wires the three layers (routes -> LibraryService ->
 * LibraryStore) and the event publisher into an Express app. Tests call
 * `createLibraryApp` directly with a temp data directory.
 */
import type { Express } from 'express';
import { createPublisher } from '../shared/events';
import { API_BASE, createBaseApp, finishApp, type ServiceOptions } from '../shared/http';
import { createLogger } from '../shared/logger';
import { libraryRoutes } from './routes';
import { LibraryService, MAX_AUDIO_BYTES } from './service';
import { LibraryStore } from './store';

/** Builds the library service app. `maxAudioBytes` exists for tests. */
export async function createLibraryApp(options: ServiceOptions & { maxAudioBytes?: number }): Promise<Express> {
  const logger = options.logger ?? createLogger('library');
  const store = new LibraryStore(options.dataDir);
  const service = new LibraryService(store, createPublisher(options.gatewayUrl, logger), options.maxAudioBytes ?? MAX_AUDIO_BYTES);
  const app = createBaseApp('library', logger);
  app.use(API_BASE, libraryRoutes(service));
  return finishApp(app, logger);
}
