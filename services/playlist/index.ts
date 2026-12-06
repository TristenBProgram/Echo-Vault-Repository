/**
 * Playlist service - process entry point (default port 4002).
 *
 * Owns playlists. Publishes `playlist.changed`; subscribes (via the gateway's
 * event bus) to `track.deleted`. Env: PORT, DATA_DIR, GATEWAY_URL, LOG_LEVEL.
 */
import { runService } from '../shared/http';
import { createPlaylistApp } from './app';

void runService('playlist', 4002, options => createPlaylistApp(options));
