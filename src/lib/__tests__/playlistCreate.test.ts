import { MAX_PLAYLIST_NAME_LENGTH, validatePlaylistName } from '../playlistCreate';
import { createPlaylist, renamePlaylist } from '../playlists';

describe('playlist name validation', () => {
  test('accepts a valid playlist name and the maximum length', () => {
    expect(validatePlaylistName('validName')).toBe(true);
    expect(validatePlaylistName('a'.repeat(MAX_PLAYLIST_NAME_LENGTH))).toBe(true);
  });

  test.each(['', '   '])('rejects blank input %j', name => {
    expect(validatePlaylistName(name)).toBe(false);
  });

  test('rejects overlong names in creation and renaming', () => {
    const name = 'a'.repeat(MAX_PLAYLIST_NAME_LENGTH + 1);
    const playlist = createPlaylist('Mix', 'Custom');

    expect(validatePlaylistName(name)).toBe(false);
    expect(() => createPlaylist(name, 'Custom')).toThrow('exceed 60 characters');
    expect(() => renamePlaylist(playlist, name)).toThrow('exceed 60 characters');
  });

  test('allows playlists with the same display name and distinct IDs', () => {
    const first = createPlaylist('My playlist', 'Custom');
    const second = createPlaylist(first.name, 'Study');

    expect(second.name).toBe(first.name);
    expect(second.id).not.toBe(first.id);
  });
});
