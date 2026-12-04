/**
 * Recommendation service - service logic layer.
 *
 * Architecture role: computes recommendations with the app's own
 * `recommendTracks` (so web and phone recommend identically), using library
 * data fetched over REST and the preferences this service owns. Also applies
 * like/hide/restore feedback and reacts to `track.deleted` events.
 */
import {
  normalizePreferences,
  recommendTracks,
  updateRecommendationFeedback,
  type Recommendation,
  type RecommendationMode,
  type RecommendationPreferences,
} from '../shared/domain';
import type { LibrarySnapshot } from './libraryClient';
import type { PreferencesStore } from './store';

export type FeedbackAction = 'like' | 'hide' | 'restore';

export type RecommendationQuery = {
  mode: RecommendationMode;
  limit: number;
  variant: number;
  previousFirstId?: string;
};

/** Business logic of the recommendation service. */
export class RecommendationService {
  constructor(
    private readonly store: PreferencesStore,
    /** Loads tracks + recents from the library service (injected for tests). */
    private readonly loadLibrary: () => Promise<LibrarySnapshot>,
  ) {}

  /** Scores the current library for the given mode. */
  async recommend(query: RecommendationQuery): Promise<Recommendation[]> {
    const { tracks, recents } = await this.loadLibrary();
    return recommendTracks(tracks, recents, query.limit, {
      mode: query.mode,
      variant: query.variant,
      previousFirstId: query.previousFirstId,
      preferences: this.store.get(),
    });
  }

  preferences(): RecommendationPreferences {
    return this.store.get();
  }

  /** Replaces all preferences after normalising them with the app's rule. */
  async replacePreferences(input: RecommendationPreferences): Promise<RecommendationPreferences> {
    const preferences = normalizePreferences(input);
    await this.store.set(preferences);
    return preferences;
  }

  /** Applies one like/hide/restore action. */
  async feedback(trackId: string, action: FeedbackAction): Promise<RecommendationPreferences> {
    const preferences = normalizePreferences(updateRecommendationFeedback(this.store.get(), trackId, action));
    await this.store.set(preferences);
    return preferences;
  }

  /** Event handler for `track.deleted`: forget the id in likes and hides. */
  async handleTrackDeleted(trackId: string): Promise<void> {
    const current = this.store.get();
    if (!current.likedIds.includes(trackId) && !current.hiddenIds.includes(trackId)) return;
    await this.store.set({
      likedIds: current.likedIds.filter(id => id !== trackId),
      hiddenIds: current.hiddenIds.filter(id => id !== trackId),
    });
  }
}
