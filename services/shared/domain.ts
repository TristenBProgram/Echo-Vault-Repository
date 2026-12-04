/**
 * Domain bridge: the single place where the services import the EchoVault
 * app's pure domain logic from `../src`.
 *
 * Architecture role: the phone app and the web backend must agree on what a
 * Track/Playlist is and on rules such as "recently played" and the
 * recommendation scoring. Instead of re-implementing those rules, every
 * service imports them from here, so a fix in `src/lib` reaches the server too.
 *
 * Why a bridge instead of direct imports: the root package is not
 * `"type": "module"`, so tsx loads `src/**\/*.ts` as CommonJS. An ESM
 * `import { x }` of such a module only sees `default` (the whole
 * `module.exports`) at runtime. `interop` unwraps that default and falls back
 * to the namespace itself, so this keeps working if the app later becomes ESM.
 */
import * as audioFileManagerModule from '../../src/lib/audioFileManager';
import * as formatModule from '../../src/lib/format';
import * as playlistsModule from '../../src/lib/playlists';
import * as recommendationsModule from '../../src/lib/recommendations';
import * as safePathModule from '../../src/lib/safePath';
import * as scanConfigModule from '../../src/lib/scanConfig';
import * as tracksModule from '../../src/lib/tracks';

export type { Playlist, PlaylistCategory, Track } from '../../src/types';
export type {
  Recommendation,
  RecommendationMode,
  RecommendationPreferences,
} from '../../src/lib/recommendations';
export type {
  FileKind,
  FileStat,
  FileSystemPort,
  ScanErrorCode,
  ScanLogger,
  ScanReport,
  ScannedAudioFile,
  SkipReason,
} from '../../src/lib/audioFileManager';
export type { ScanLimits } from '../../src/lib/scanConfig';

/** Returns the module's real exports whether it was loaded as ESM or CommonJS. */
function interop<T extends object>(ns: T): T {
  const fallback = (ns as { default?: unknown }).default;
  return fallback && typeof fallback === 'object' ? (fallback as T) : ns;
}

const tracks = interop(tracksModule);
const playlists = interop(playlistsModule);
const recommendations = interop(recommendationsModule);
const format = interop(formatModule);
const audioFileManager = interop(audioFileManagerModule);
const scanConfig = interop(scanConfigModule);
const safePath = interop(safePathModule);

/** App rule: move a track to the front of the recently-played list (deduped, capped). */
export const addRecent = tracks.addRecent;
/** App constant: how many recently played ids are kept. */
export const MAX_RECENTS = tracks.MAX_RECENTS;

/** App rule: add a track id to a playlist without duplicates. */
export const addSongToPlaylist = playlists.addSongToPlaylist;
/** App rule: remove a track id from a playlist. */
export const removeSongFromPlaylist = playlists.removeSongFromPlaylist;
/** App rule: rename a playlist (trims, rejects empty names). */
export const renamePlaylist = playlists.renamePlaylist;

/** App rule: offline recommendation scoring over tracks + recent history. */
export const recommendTracks = recommendations.recommendTracks;
/** App rule: sanitize like/hide preferences (dedupe, hidden wins over liked). */
export const normalizePreferences = recommendations.normalizePreferences;
/** App rule: apply one like/hide/restore action to the preferences. */
export const updateRecommendationFeedback = recommendations.updateRecommendationFeedback;

/** App rule: derive a song's title and artist from its file name. */
export const parseFilename = format.parseFilename;

// --- Scan Device (CWE-59) ----------------------------------------------------
// The server scans its music folders with the SAME scanner the app uses, so
// the link, loop, approved-folder and signature rules are identical on every
// platform. Only the FileSystemPort differs (services/library/nodeFileSystem.ts).

/** App scanner: walks approved folders without following links and validates each file. */
export const AudioFileManager = audioFileManager.AudioFileManager;
export type AudioFileManager = audioFileManagerModule.AudioFileManager;
/** Typed error thrown when a scan's start folder is unusable (INVALID_PATH / NOT_FOUND / RESTRICTED). */
export const ScanError = audioFileManager.ScanError;
export type ScanError = audioFileManagerModule.ScanError;
/** Default scan limits (file size, name length, depth, files per scan). */
export const DEFAULT_SCAN_LIMITS = scanConfig.DEFAULT_SCAN_LIMITS;
/** App path rule: canonical absolute POSIX path, or null for anything odd. */
export const normalizePosixPath = safePath.normalizePosixPath;
/** App path rule: true only if a path is strictly inside one of the folders. */
export const isInsideAnyFolder = safePath.isInsideAnyFolder;
