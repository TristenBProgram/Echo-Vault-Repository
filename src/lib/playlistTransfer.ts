import type { Playlist, PlaylistCategory, Track } from '../types';

const CATEGORIES: PlaylistCategory[] = [
  'Workout', 'Study', 'Driving', 'Chill', 'Party', 'Sleep',
  'Hip-Hop', 'R&B', 'Pop', 'Country', 'Rock', 'Favorites', 'Custom',
];

export type PlaylistTrackDescriptor = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  fileName?: string;
};

export type PlaylistTransfer = {
  format: 'echovault-playlist';
  version: 1;
  exportedAt: string;
  playlist: {
    name: string;
    category: PlaylistCategory;
  };
  tracks: PlaylistTrackDescriptor[];
};

export type PlaylistMatchResult = {
  trackIds: string[];
  missing: PlaylistTrackDescriptor[];
};

export function exportPlaylistData(playlist: Playlist, libraryTracks: Track[]): PlaylistTransfer {
  const byId = new Map(libraryTracks.map(track => [track.id, track]));
  const tracks = playlist.trackIds
    .map(id => byId.get(id))
    .filter((track): track is Track => track !== undefined)
    .map(track => ({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      ...(track.fileName ? { fileName: track.fileName } : {}),
    }));

  return {
    format: 'echovault-playlist',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlist: { name: playlist.name, category: playlist.category },
    tracks,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parsePlaylistData(input: string): PlaylistTransfer {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error('This file is not valid JSON.');
  }

  if (!isRecord(value) || value.format !== 'echovault-playlist' || value.version !== 1) {
    throw new Error('This is not a supported EchoVault playlist file.');
  }
  if (!isRecord(value.playlist) || !Array.isArray(value.tracks)) {
    throw new Error('The playlist file is missing required information.');
  }

  const name = value.playlist.name;
  const category = value.playlist.category;
  if (typeof name !== 'string' || !name.trim() || name.length > 100) {
    throw new Error('The playlist name in this file is invalid.');
  }
  if (typeof category !== 'string' || !CATEGORIES.includes(category as PlaylistCategory)) {
    throw new Error('The playlist category in this file is invalid.');
  }
  if (value.tracks.length > 5000) {
    throw new Error('This playlist contains too many songs to import.');
  }

  const tracks: PlaylistTrackDescriptor[] = value.tracks.map((item, index) => {
    if (!isRecord(item)
      || typeof item.id !== 'string'
      || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.artist !== 'string'
      || typeof item.duration !== 'number' || !Number.isFinite(item.duration)
      || item.duration < 0
      || (item.fileName !== undefined && typeof item.fileName !== 'string')) {
      throw new Error(`Song ${index + 1} in this playlist file is invalid.`);
    }
    return {
      id: item.id,
      title: item.title,
      artist: item.artist,
      duration: item.duration,
      ...(typeof item.fileName === 'string' ? { fileName: item.fileName } : {}),
    };
  });

  return {
    format: 'echovault-playlist',
    version: 1,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : '',
    playlist: { name: name.trim(), category: category as PlaylistCategory },
    tracks,
  };
}

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\\s+/g, ' ');
}

function metadataKey(title: string, artist: string): string {
  return `${normalize(title)}::${normalize(artist)}`;
}

export function matchPlaylistTracks(
  importedTracks: PlaylistTrackDescriptor[],
  libraryTracks: Track[],
): PlaylistMatchResult {
  const byId = new Map(libraryTracks.map(track => [track.id, track]));
  const byMetadata = new Map<string, Track[]>();
  for (const track of libraryTracks) {
    const key = metadataKey(track.title, track.artist);
    const matches = byMetadata.get(key) ?? [];
    matches.push(track);
    byMetadata.set(key, matches);
  }

  const trackIds: string[] = [];
  const missing: PlaylistTrackDescriptor[] = [];
  const used = new Set<string>();

  for (const imported of importedTracks) {
    const exact = byId.get(imported.id);
    const exactMatches = exact
      && metadataKey(exact.title, exact.artist) === metadataKey(imported.title, imported.artist)
      ? exact
      : undefined;
    const metadataMatches = byMetadata.get(metadataKey(imported.title, imported.artist)) ?? [];
    const match = exactMatches
      ?? (metadataMatches.length === 1 ? metadataMatches[0] : undefined);

    if (!match || used.has(match.id)) {
      missing.push(imported);
      continue;
    }
    used.add(match.id);
    trackIds.push(match.id);
  }

  return { trackIds, missing };
}
