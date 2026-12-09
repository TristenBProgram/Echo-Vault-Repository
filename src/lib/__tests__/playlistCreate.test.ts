import { isPlaylistNameUnique, MAX_PLAYLIST_NAME_LENGTH, validatePlaylistName } from '../playlistCreate';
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

  test('rejects duplicate playlist names regardless of capitalization or extra spaces', () => {
    const first = createPlaylist('My playlist', 'Custom');

    expect(isPlaylistNameUnique('My playlist', [first])).toBe(false);
    expect(isPlaylistNameUnique('MY   PLAYLIST', [first])).toBe(false);
  });

  test('allows a playlist to keep its own name when renaming', () => {
    const first = createPlaylist('My playlist', 'Custom');

    expect(isPlaylistNameUnique(first.name, [first], first.id)).toBe(true);
  });

  test('allows distinct playlist names', () => {
    const first = createPlaylist('My playlist', 'Custom');

    expect(isPlaylistNameUnique('Study playlist', [first])).toBe(true);
  });
});
