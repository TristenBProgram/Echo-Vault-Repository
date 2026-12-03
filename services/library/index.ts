/**
 * Library service - process entry point (default port 4001).
 *
 * Owns tracks, uploaded audio and recently-played history. Publishes
 * `track.deleted` and `track.played` to the gateway's event bus.
 * Env: PORT, DATA_DIR, GATEWAY_URL, LOG_LEVEL.
 */
import { runService } from '../shared/http';
import { createLibraryApp } from './app';

void runService('library', 4001, options => createLibraryApp(options));
