/**
 * Playlist service - service logic layer.
 *
 * Architecture role: playlist rules. Mutations reuse the app's pure functions
 * (`renamePlaylist`, `addSongToPlaylist`, `removeSongFromPlaylist`) so the
 * web backend behaves exactly like the phone app. Every change publishes
 * `playlist.changed`; the `track.deleted` event from the library service is
 * handled here by removing the track from every playlist.
 */
import {
  addSongToPlaylist,
  removeSongFromPlaylist,
  renamePlaylist,
  type Playlist,
  type PlaylistCategory,
} from '../shared/domain';
import { notFound } from '../shared/errors';
import type { Publisher } from '../shared/events';
import type { PlaylistStore } from './store';

/**
 * Every valid category. Typed as a Record so the compiler fails if the app
 * adds a category to `PlaylistCategory` and this list is not updated.
 */
const CATEGORY_SET: Record<PlaylistCategory, true> = {
  Workout: true, Study: true, Driving: true, Chill: true, Party: true, Sleep: true,
  'Hip-Hop': true, 'R&B': true, Pop: true, Country: true, Rock: true, Favorites: true, Custom: true,
};
export const PLAYLIST_CATEGORIES = Object.keys(CATEGORY_SET) as PlaylistCategory[];
export const PLAYLIST_NAME_MAX = 200;

/** Business logic of the playlist service. */
export class PlaylistService {
  constructor(
    private readonly store: PlaylistStore,
    private readonly publish: Publisher,
  ) {}

  /** All playlists, oldest first (creation order, ties by id). */
  list(): Playlist[] {
    return this.store.list().sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }

  /** One playlist, or a 404. */
  get(id: string): Playlist {
    const playlist = this.store.get(id);
    if (!playlist) throw notFound(`Playlist ${JSON.stringify(id)} not found`);
    return playlist;
  }

  /** Creates or replaces a whole (already validated) playlist. */
  async upsert(playlist: Playlist): Promise<{ playlist: Playlist; created: boolean }> {
    const created = !this.store.get(playlist.id);
    const stored = { ...playlist, name: playlist.name.trim() };
    await this.commit(stored, 'upserted');
    return { playlist: stored, created };
  }

  /** Renames with the app's `renamePlaylist` (trims, bumps updatedAt). */
  async rename(id: string, name: string): Promise<Playlist> {
    const playlist = renamePlaylist(this.get(id), name, PLAYLIST_NAME_MAX);
    await this.commit(playlist, 'renamed');
    return playlist;
  }

  /** Adds a track id with the app's no-duplicates rule. */
  async addTrack(id: string, trackId: string): Promise<Playlist> {
    const current = this.get(id);
    const playlist = addSongToPlaylist(current, trackId);
    if (playlist !== current) await this.commit(playlist, 'tracks');
    return playlist;
  }

  /** Removes a track id (a no-op if it was not in the playlist). */
  async removeTrack(id: string, trackId: string): Promise<Playlist> {
    const current = this.get(id);
    if (!current.trackIds.includes(trackId)) return current;
    const playlist = removeSongFromPlaylist(current, trackId);
    await this.commit(playlist, 'tracks');
    return playlist;
  }

  /** Deletes a playlist or throws 404. */
  async delete(id: string): Promise<void> {
    this.get(id);
    this.store.delete(id);
    await this.store.save();
    this.publish('playlist.changed', { playlistId: id, change: 'deleted' });
  }

  /**
   * Event handler for `track.deleted`: the library no longer has the track,
   * so it is removed from every playlist that referenced it.
   * @returns how many playlists changed.
   */
  async handleTrackDeleted(trackId: string): Promise<number> {
    const affected = this.store.list().filter(playlist => playlist.trackIds.includes(trackId));
    for (const playlist of affected) this.store.set(removeSongFromPlaylist(playlist, trackId));
    if (affected.length) await this.store.save();
    for (const playlist of affected) this.publish('playlist.changed', { playlistId: playlist.id, change: 'tracks' });
    return affected.length;
  }

  private async commit(playlist: Playlist, change: 'upserted' | 'renamed' | 'tracks'): Promise<void> {
    this.store.set(playlist);
    await this.store.save();
    this.publish('playlist.changed', { playlistId: playlist.id, change });
  }
}
