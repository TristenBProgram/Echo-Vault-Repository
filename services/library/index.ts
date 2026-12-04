/**
 * Library service - process entry point (default port 4001).
 *
 * Owns tracks, uploaded audio, recently-played history and scans of the
 * server's music folders. Publishes `track.deleted`, `track.played` and
 * `scan.completed` to the gateway's event bus.
 * Env: PORT, DATA_DIR, GATEWAY_URL, LOG_LEVEL, MUSIC_DIRS (folders that may be
 * scanned, separated by the path delimiter; unset = scanning disabled).
 */
import { runService } from '../shared/http';
import { createLibraryApp } from './app';

void runService('library', 4001, options => createLibraryApp({ ...options, musicDirs: process.env.MUSIC_DIRS }));
