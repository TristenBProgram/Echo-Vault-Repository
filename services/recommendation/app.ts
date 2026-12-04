/**
 * Recommendation service - composition root: routes -> RecommendationService
 * -> PreferencesStore, plus the REST client for the library service.
 */
import type { Express } from 'express';
import { API_BASE, createBaseApp, finishApp, type ServiceOptions } from '../shared/http';
import { createLogger } from '../shared/logger';
import { fetchLibrary } from './libraryClient';
import { recommendationEventRoutes, recommendationRoutes } from './routes';
import { RecommendationService } from './service';
import { PreferencesStore } from './store';

/**
 * Builds the recommendation service app. `libraryUrl` is the library
 * service's base URL. The gateway URL is unused today (this service
 * publishes no events) but accepted for a uniform service signature.
 */
export async function createRecommendationApp(options: ServiceOptions & { libraryUrl: string }): Promise<Express> {
  const logger = options.logger ?? createLogger('recommendation');
  const service = new RecommendationService(new PreferencesStore(options.dataDir), () => fetchLibrary(options.libraryUrl));
  const app = createBaseApp('recommendation', logger);
  app.use(API_BASE, recommendationRoutes(service));
  app.use('/internal', recommendationEventRoutes(service));
  return finishApp(app, logger);
}
