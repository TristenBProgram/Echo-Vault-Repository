import type { Playlist } from '../types';

export const MAX_PLAYLIST_NAME_LENGTH = 60;

export function validatePlaylistName(name: string): boolean {
  return name.trim().length > 0 && name.length <= MAX_PLAYLIST_NAME_LENGTH;
}


export function isPlaylistNameUnique(
  name: string,
  playlists: Playlist[],
  excludePlaylistId?: string,
): boolean {
  const normalizedName = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return !playlists.some(playlist =>
    playlist.id !== excludePlaylistId
    && playlist.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalizedName,
  );
}
