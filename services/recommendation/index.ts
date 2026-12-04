/**
 * Recommendation service - process entry point (default port 4003).
 *
 * Owns like/hide preferences; reads tracks + recents from the library service
 * over REST (`LIBRARY_URL`, default http://localhost:4001); subscribes to
 * `track.deleted`. Env: PORT, DATA_DIR, GATEWAY_URL, LIBRARY_URL, LOG_LEVEL.
 */
import { runService } from '../shared/http';
import { createRecommendationApp } from './app';

void runService('recommendation', 4003, options =>
  createRecommendationApp({ ...options, libraryUrl: process.env.LIBRARY_URL ?? 'http://localhost:4001' }),
);
