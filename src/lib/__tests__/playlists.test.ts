import {
  createPlaylist,
  addSongToPlaylist,
  removeSongFromPlaylist,
  renamePlaylist,
  sortPlaylists,
  searchPlaylists,
  updatePlaylist,
  deletePlaylist,
  addTrackToPlaylists,
  getPlaylistTracks,
} from '../playlists';

import { makeTrack } from '../testUtils';

const study = 'Study';
const workout = 'Workout';

describe('EchoVault Playlist Organizer Unit Tests', () => {

  test('creates a playlist successfully', () => {
    const playlist = createPlaylist('  My Music  ', study);

    expect(playlist).toEqual({
      id: expect.stringMatching(/^\d+-[a-z0-9]+$/),
      name: 'My Music',
      category: study,
      trackIds: [],
      createdAt: expect.any(Number),
      updatedAt: playlist.createdAt,
    });
  });

  test.each(['', '   '])('rejects an empty playlist name %j', name => {
    expect(() => createPlaylist(name, study)).toThrow(
      'Playlist name cannot be empty'
    );
  });

  test('adds a song without changing the original playlist or losing its information', () => {
    const playlist = { ...createPlaylist('Favorites', study), trackIds: ['existing'], updatedAt: 0 };
    const original = { ...playlist, trackIds: [...playlist.trackIds] };

    const updated = addSongToPlaylist(playlist, 'song1');

    expect(updated).toEqual({
      ...original,
      trackIds: ['existing', 'song1'],
      updatedAt: expect.any(Number),
    });
    expect(updated.updatedAt).toBeGreaterThan(original.updatedAt);
    expect(updated).not.toBe(playlist);
    expect(updated.trackIds).not.toBe(playlist.trackIds);
    expect(playlist).toEqual(original);
  });

  test('does not add duplicate songs', () => {
    const playlist = createPlaylist('Favorites', study);

    const first = addSongToPlaylist(playlist, 'song1');
    const second = addSongToPlaylist(first, 'song1');

    expect(second.trackIds).toEqual(['song1']);
    expect(second).toBe(first);
  });

  test('removes a song from a playlist', () => {
    const playlist = createPlaylist('Favorites', study);

    const added = addSongToPlaylist(playlist, 'song1');
    const removed = removeSongFromPlaylist(added, 'song1');

    expect(removed.trackIds).not.toContain('song1');
  });

  test('renames a playlist', () => {
    const playlist = createPlaylist('Old Name', study);

    const renamed = renamePlaylist(playlist, 'New Name');

    expect(renamed.name).toBe('New Name');
  });

  test('rejects an empty new name', () => {
    const playlist = createPlaylist('Favorites', study);

    expect(() => renamePlaylist(playlist, '  ')).toThrow(
      'Playlist name cannot be empty'
    );
  });

  test('sorts playlists by name', () => {
    const a = createPlaylist('Z Music', study);
    const b = createPlaylist('A Music', study);

    const sorted = sortPlaylists([a, b], 'name');

    expect(sorted.map(p => p.name)).toEqual([
      'A Music',
      'Z Music'
    ]);
  });

  test('sorts playlists by category', () => {
    const a = createPlaylist('Gym', workout);
    const b = createPlaylist('Homework', study);

    const sorted = sortPlaylists([a, b], 'category');

    expect(sorted.map(p => p.category)).toEqual([
      study,
      workout
    ]);
  });

  test('retrieves playlist songs from library', () => {
    const playlist = createPlaylist('Favorites', study);
    const updated = addSongToPlaylist(playlist, 'song1');

    const tracks = [
      makeTrack({ id: 'song1', title: 'First Song' }),
      makeTrack({ id: 'song2', title: 'Second Song' }),
    ];

    const result = getPlaylistTracks(updated, tracks);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('song1');
  });
  test('checks library membership before adding a track to an existing playlist', () => {
    const playlist = createPlaylist('Favorites', study);
    const playlists = [playlist];
    const track = makeTrack({ id: 'song1' });

    expect(addTrackToPlaylists(playlists, playlist.id, 'missing', [track])).toBe(playlists);
    expect(addTrackToPlaylists(playlists, 'missing', track.id, [track])).toBe(playlists);
    expect(addTrackToPlaylists(playlists, playlist.id, track.id, [track])[0].trackIds).toEqual([track.id]);
  });

  test('skips updates when a playlist is missing and deletes only the target playlist', () => {
    const first = createPlaylist('First', study);
    const second = createPlaylist('Second', workout);
    const playlists = [first, second];

    expect(updatePlaylist(playlists, 'missing', () => { throw new Error('unexpected update'); })).toBe(playlists);
    expect(deletePlaylist(playlists, 'missing')).toBe(playlists);
    expect(deletePlaylist(playlists, first.id)).toEqual([second]);
    expect(playlists).toEqual([first, second]);
  });

  test('sorts by category with names as a tie-breaker and by latest update', () => {
    const first = { ...createPlaylist('Z Mix', study), updatedAt: 3 };
    const second = { ...createPlaylist('A Mix', study), updatedAt: 1 };
    const playlists = [first, second];

    expect(sortPlaylists(playlists, 'category')).toEqual([second, first]);
    expect(sortPlaylists([second, first], 'recent')).toEqual([first, second]);
    expect(searchPlaylists(playlists, ' STUDY ')).toEqual(playlists);
    expect(searchPlaylists(playlists, 'a mix')).toEqual([second]);
    expect(playlists).toEqual([first, second]);
  });
});
