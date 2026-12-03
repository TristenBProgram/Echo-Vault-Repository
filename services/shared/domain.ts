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
import * as playlistsModule from '../../src/lib/playlists';
import * as recommendationsModule from '../../src/lib/recommendations';
import * as tracksModule from '../../src/lib/tracks';

export type { Playlist, PlaylistCategory, Track } from '../../src/types';
export type {
  Recommendation,
  RecommendationMode,
  RecommendationPreferences,
} from '../../src/lib/recommendations';

/** Returns the module's real exports whether it was loaded as ESM or CommonJS. */
function interop<T extends object>(ns: T): T {
  const fallback = (ns as { default?: unknown }).default;
  return fallback && typeof fallback === 'object' ? (fallback as T) : ns;
}

const tracks = interop(tracksModule);
const playlists = interop(playlistsModule);
const recommendations = interop(recommendationsModule);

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
