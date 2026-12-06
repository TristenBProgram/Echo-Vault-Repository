import type { Playlist, PlaylistCategory, Track } from '../types';
import { MAX_PLAYLIST_NAME_LENGTH } from './playlistCreate';

export type PlaylistSort = 'name' | 'category' | 'recent';

function normalizePlaylistName(name: string, maxLength: number): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Playlist name cannot be empty');
  if (name.length > maxLength) throw new Error(`Playlist name cannot exceed ${maxLength} characters`);
  return trimmed;
}

export function createPlaylist(name: string, category: PlaylistCategory, maxLength = MAX_PLAYLIST_NAME_LENGTH): Playlist {
  const playlistName = normalizePlaylistName(name, maxLength);
  const now = Date.now();

  return {
    id: `${now}-${Math.random().toString(36).slice(2)}`,
    name: playlistName,
    category,
    trackIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function addSongToPlaylist(playlist: Playlist, trackId: string): Playlist {
  if (!trackId.trim() || playlist.trackIds.includes(trackId)) return playlist;

  return {
    ...playlist,
    trackIds: [...playlist.trackIds, trackId],
    updatedAt: Date.now(),
  };
}

export function removeSongFromPlaylist(playlist: Playlist, trackId: string): Playlist {
  if (!playlist.trackIds.includes(trackId)) return playlist;

  return {
    ...playlist,
    trackIds: playlist.trackIds.filter(id => id !== trackId),
    updatedAt: Date.now(),
  };
}

export function renamePlaylist(playlist: Playlist, name: string, maxLength = MAX_PLAYLIST_NAME_LENGTH): Playlist {
  return {
    ...playlist,
    name: normalizePlaylistName(name, maxLength),
    updatedAt: Date.now(),
  };
}

export function updatePlaylist(
  playlists: Playlist[],
  playlistId: string,
  update: (playlist: Playlist) => Playlist,
): Playlist[] {
  const index = playlists.findIndex(playlist => playlist.id === playlistId);
  if (index === -1) return playlists;

  const updated = update(playlists[index]);
  if (updated === playlists[index]) return playlists;

  const next = [...playlists];
  next[index] = updated;
  return next;
}

export function addTrackToPlaylists(
  playlists: Playlist[],
  playlistId: string,
  trackId: string,
  libraryTracks: Track[],
): Playlist[] {
  if (!libraryTracks.some(track => track.id === trackId)) return playlists;
  return updatePlaylist(playlists, playlistId, playlist => addSongToPlaylist(playlist, trackId));
}

export function deletePlaylist(playlists: Playlist[], playlistId: string): Playlist[] {
  if (!playlists.some(playlist => playlist.id === playlistId)) return playlists;
  return playlists.filter(playlist => playlist.id !== playlistId);
}

export function searchPlaylists(playlists: Playlist[], query: string): Playlist[] {
  const search = query.trim().toLowerCase();
  if (!search) return playlists;

  return playlists.filter(playlist =>
    playlist.name.toLowerCase().includes(search) ||
    playlist.category.toLowerCase().includes(search),
  );
}

const comparePlaylistNames = (a: Playlist, b: Playlist) => a.name.localeCompare(b.name);

export function sortPlaylists(playlists: Playlist[], sort: PlaylistSort): Playlist[] {
  if (sort === 'category') {
    return [...playlists].sort((a, b) =>
      a.category.localeCompare(b.category) || comparePlaylistNames(a, b),
    );
  }
  if (sort === 'recent') {
    return [...playlists].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return [...playlists].sort(comparePlaylistNames);
}

export function getPlaylistTracks(playlist: Playlist, libraryTracks: Track[]): Track[] {
  const trackMap = new Map(libraryTracks.map(track => [track.id, track]));

  return playlist.trackIds
    .map(id => trackMap.get(id))
    .filter((track): track is Track => track !== undefined);
}
