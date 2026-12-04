import type { Track } from '../types';
import { hashString } from './format';

export type Recommendation = { track: Track; reason: string };
export type RecommendationMode = 'personal' | 'discover' | 'liked';
export type RecommendationPreferences = {
  likedIds: string[];
  hiddenIds: string[];
  preferredArtists: string[];
};
export type RecommendationOptions = {
  mode?: RecommendationMode;
  variant?: number;
  previousFirstId?: string;
  preferences?: RecommendationPreferences;
};

const artistKey = (artist: string) => artist.trim().toLowerCase();
const knownArtist = (key: string) => key !== '' && key !== 'unknown artist';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uniqueIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
    : [];
}

function uniqueArtists(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const artists: string[] = [];

  for (const artist of value) {
    if (typeof artist !== 'string') continue;
    const name = artist.trim();
    const key = artistKey(name);
    if (!knownArtist(key) || seen.has(key)) continue;
    seen.add(key);
    artists.push(name);
  }
  return artists;
}

/** Accept old libraries and reject malformed feedback without losing music. */
export function normalizePreferences(value: unknown): RecommendationPreferences {
  const source = isRecord(value) ? value : {};
  const hiddenIds = uniqueIds(source.hiddenIds);
  const hidden = new Set(hiddenIds);
  return {
    likedIds: uniqueIds(source.likedIds).filter(id => !hidden.has(id)),
    hiddenIds,
    preferredArtists: uniqueArtists(source.preferredArtists),
  };
}

export function updateRecommendationFeedback(
  preferences: RecommendationPreferences,
  id: string,
  action: 'like' | 'hide' | 'restore',
): RecommendationPreferences {
  const current = normalizePreferences(preferences);
  const likedIds = current.likedIds.filter(value => value !== id);
  const hiddenIds = current.hiddenIds.filter(value => value !== id);
  if (action === 'like' && !current.likedIds.includes(id)) likedIds.push(id);
  if (action === 'hide') hiddenIds.push(id);
  return {
    likedIds: action === 'restore' ? current.likedIds : likedIds,
    hiddenIds,
    preferredArtists: current.preferredArtists,
  };
}

export function updatePreferredArtist(
  preferences: RecommendationPreferences,
  artist: string,
  selected: boolean,
): RecommendationPreferences {
  const current = normalizePreferences(preferences);
  const name = typeof artist === 'string' ? artist.trim() : '';
  const key = artistKey(name);
  if (!knownArtist(key)) return current;

  const preferredArtists = current.preferredArtists.filter(value => artistKey(value) !== key);
  if (selected) preferredArtists.push(name);
  return { ...current, preferredArtists };
}

// Stable within a mix; an explicit refresh changes the variation, not every render.
function variation(id: string, variant: number): number {
  if (!variant) return 0;
  let hash = hashString(id) ^ Math.imul(variant, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff * 3;
}

type RecommendationCandidate = {
  track: Track;
  artist: string;
  score: number;
  reason: string;
};

type RecommendationContext = {
  recentPosition: Map<string, number>;
  artistAffinity: Map<string, number>;
  maxAffinity: number;
};

function buildRecommendationContext(
  byId: ReadonlyMap<string, Track>,
  history: string[],
  hidden: ReadonlySet<string>,
  liked: ReadonlySet<string>,
  preferredArtists: ReadonlySet<string>,
): RecommendationContext {
  const recentPosition = new Map(history.map((id, index) => [id, index]));
  const artistAffinity = new Map<string, number>();

  history.forEach((id, index) => {
    const track = byId.get(id);
    if (!track || hidden.has(id)) return;
    const key = artistKey(track.artist);
    if (knownArtist(key)) artistAffinity.set(key, (artistAffinity.get(key) ?? 0) + 1 / (index + 1));
  });

  for (const id of liked) {
    const track = byId.get(id);
    if (!track) continue;
    const key = artistKey(track.artist);
    if (knownArtist(key)) artistAffinity.set(key, (artistAffinity.get(key) ?? 0) + 2);
  }
  for (const artist of preferredArtists) {
    artistAffinity.set(artist, (artistAffinity.get(artist) ?? 0) + 2);
  }

  return {
    recentPosition,
    artistAffinity,
    maxAffinity: Math.max(0, ...artistAffinity.values()),
  };
}

function scoreCandidate(
  track: Track,
  context: RecommendationContext,
  liked: ReadonlySet<string>,
  preferredArtists: ReadonlySet<string>,
  mode: RecommendationMode | undefined,
  variant: number,
): RecommendationCandidate {
  const artist = artistKey(track.artist);
  const interest = context.maxAffinity
    ? (context.artistAffinity.get(artist) ?? 0) / context.maxAffinity
    : 0;
  const position = context.recentPosition.get(track.id);
  const isLiked = liked.has(track.id);
  const isPreferredArtist = preferredArtists.has(artist);
  const score = interest * 4 + (position === undefined ? 3 : -2 / (position + 1)) +
    (isLiked ? 3 : 0) + variation(track.id, variant);
  const reason = !context.recentPosition.size
    ? 'Start with your downloaded music'
    : interest > 0 && position === undefined
      ? `More from ${track.artist.trim()}`
      : position === undefined
        ? 'Outside your recent rotation'
        : 'An artist in your recent listening';

  return {
    track,
    artist,
    score,
    reason: isLiked ? 'A song you liked'
      : isPreferredArtist ? `From an artist you chose: ${track.artist.trim()}`
      : mode === 'discover' ? 'Outside your recent rotation'
        : !context.recentPosition.size && interest > 0
          ? `From an artist you liked: ${track.artist.trim()}`
          : position !== undefined && !interest ? 'Revisit a recent listen' : reason,
  };
}

function buildCandidates(
  library: Track[],
  context: RecommendationContext,
  hidden: ReadonlySet<string>,
  liked: ReadonlySet<string>,
  preferredArtists: ReadonlySet<string>,
  options: RecommendationOptions,
): RecommendationCandidate[] {
  return library
    .filter(track =>
      !hidden.has(track.id) &&
      (options.mode !== 'discover' || !context.recentPosition.has(track.id)) &&
      (options.mode !== 'liked' || liked.has(track.id)),
    )
    .map(track => scoreCandidate(
      track, context, liked, preferredArtists, options.mode, options.variant ?? 0,
    ))
    // Stable tie-breaks keep the mix deterministic across renders.
    .sort((a, b) =>
      b.track.addedAt - a.track.addedAt ||
      a.track.title.localeCompare(b.track.title) ||
      a.track.id.localeCompare(b.track.id),
    );
}

function selectDiverseRecommendations(
  candidates: RecommendationCandidate[],
  limit: number,
  previousFirstId?: string,
): Recommendation[] {
  const selected: Recommendation[] = [];
  const artistCounts = new Map<string, number>();

  while (candidates.length && selected.length < limit) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    candidates.forEach((candidate, index) => {
      // A refreshed mix starts with a different song when another is available.
      if (!selected.length && candidates.length > 1 && candidate.track.id === previousFirstId) return;
      const count = knownArtist(candidate.artist) ? artistCounts.get(candidate.artist) ?? 0 : 0;
      const score = candidate.score - count * 4;
      if (score > bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    });

    const [pick] = candidates.splice(bestIndex, 1);
    selected.push({ track: pick.track, reason: pick.reason });
    artistCounts.set(pick.artist, (artistCounts.get(pick.artist) ?? 0) + 1);
  }
  return selected;
}

/**
 * Offline recommendations using the existing, newest-first recent history.
 * History contains distinct tracks, so this measures recent artist interest,
 * not play counts. Unknown metadata never implies artist similarity.
 */
export function recommendTracks(
  tracks: readonly Track[],
  recentIds: readonly string[],
  limit = 20,
  options: RecommendationOptions = {},
): Recommendation[] {
  if (!Number.isFinite(limit) || limit < 1) return [];
  const library = [...new Map(tracks.map(track => [track.id, track])).values()];
  const byId = new Map(library.map(track => [track.id, track]));
  const history = [...new Set(recentIds)].filter(id => byId.has(id));
  const preferences = normalizePreferences(options.preferences);
  const hidden = new Set(preferences.hiddenIds);
  const liked = new Set(preferences.likedIds.filter(id => byId.has(id) && !hidden.has(id)));
  const libraryArtists = new Set(library.map(track => artistKey(track.artist)).filter(knownArtist));
  const preferredArtists = new Set(
    preferences.preferredArtists.map(artistKey).filter(artist => libraryArtists.has(artist)),
  );
  const context = buildRecommendationContext(byId, history, hidden, liked, preferredArtists);
  const candidates = buildCandidates(library, context, hidden, liked, preferredArtists, options);

  return selectDiverseRecommendations(candidates, Math.floor(limit), options.previousFirstId);
}
