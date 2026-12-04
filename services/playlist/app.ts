/**
 * Playlist service - composition root: routes -> PlaylistService ->
 * PlaylistStore, plus the event publisher and the internal event endpoint.
 */
import type { Express } from 'express';
import { createPublisher } from '../shared/events';
import { API_BASE, createBaseApp, finishApp, type ServiceOptions } from '../shared/http';
import { createLogger } from '../shared/logger';
import { playlistEventRoutes, playlistRoutes } from './routes';
import { PlaylistService } from './service';
import { PlaylistStore } from './store';

/** Builds the playlist service app. */
export async function createPlaylistApp(options: ServiceOptions): Promise<Express> {
  const logger = options.logger ?? createLogger('playlist');
  const service = new PlaylistService(new PlaylistStore(options.dataDir), createPublisher(options.gatewayUrl, logger));
  const app = createBaseApp('playlist', logger);
  app.use(API_BASE, playlistRoutes(service));
  app.use('/internal', playlistEventRoutes(service));
  return finishApp(app, logger);
}
