/**
 * Playlist service - data store layer.
 *
 * Architecture role: the playlist service alone owns playlists. They are kept
 * in memory in a Map (safe for any client-chosen id) and persisted as one
 * JSON document, `playlists.json`, written atomically in the service's own
 * data directory. Ids never become file names here.
 */
import path from 'node:path';
import type { Playlist } from '../shared/domain';
import { JsonFile } from '../shared/jsonStore';

type PlaylistDocument = { version: 1; playlists: Playlist[] };

/** Persistent state of the playlist service. */
export class PlaylistStore {
  private readonly doc: JsonFile<PlaylistDocument>;
  private readonly playlists = new Map<string, Playlist>();

  /** Loads (or initialises) the store inside `dataDir`. */
  constructor(dataDir: string) {
    this.doc = new JsonFile<PlaylistDocument>(path.join(dataDir, 'playlists.json'));
    for (const playlist of this.doc.load(() => ({ version: 1, playlists: [] })).playlists ?? []) {
      this.playlists.set(playlist.id, playlist);
    }
  }

  list(): Playlist[] {
    return [...this.playlists.values()];
  }

  get(id: string): Playlist | undefined {
    return this.playlists.get(id);
  }

  set(playlist: Playlist): void {
    this.playlists.set(playlist.id, playlist);
  }

  delete(id: string): boolean {
    return this.playlists.delete(id);
  }

  /** Persists all playlists atomically. */
  save(): Promise<void> {
    return this.doc.save({ version: 1, playlists: this.list() });
  }
}
