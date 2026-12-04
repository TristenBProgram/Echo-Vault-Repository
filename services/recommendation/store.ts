/**
 * Recommendation service - data store layer.
 *
 * Architecture role: the recommendation service owns only the listener's
 * like/hide preferences (tracks and history stay with the library service).
 * They are persisted as `preferences.json` in its own data directory,
 * written atomically, and normalised with the app's rule on load.
 */
import path from 'node:path';
import { normalizePreferences, type RecommendationPreferences } from '../shared/domain';
import { JsonFile } from '../shared/jsonStore';

type PreferencesDocument = { version: 1; preferences: RecommendationPreferences };

/** Persistent state of the recommendation service. */
export class PreferencesStore {
  private readonly doc: JsonFile<PreferencesDocument>;
  private current: RecommendationPreferences;

  /** Loads (or initialises) the store inside `dataDir`. */
  constructor(dataDir: string) {
    this.doc = new JsonFile<PreferencesDocument>(path.join(dataDir, 'preferences.json'));
    const loaded = this.doc.load(() => ({ version: 1, preferences: { likedIds: [], hiddenIds: [] } }));
    this.current = normalizePreferences(loaded.preferences);
  }

  get(): RecommendationPreferences {
    return this.current;
  }

  /** Replaces the preferences and persists them atomically. */
  async set(preferences: RecommendationPreferences): Promise<void> {
    this.current = preferences;
    await this.doc.save({ version: 1, preferences });
  }
}
