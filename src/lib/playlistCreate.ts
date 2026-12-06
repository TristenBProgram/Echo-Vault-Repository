export const MAX_PLAYLIST_NAME_LENGTH = 60;

export function validatePlaylistName(name: string): boolean {
  return name.trim().length > 0 && name.length <= MAX_PLAYLIST_NAME_LENGTH;
}
