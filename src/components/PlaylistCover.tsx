import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Track } from '../types';
import { colors } from '../theme';
import { Artwork } from './Artwork';

type Props = {
  tracks: Track[];
  size: number;
  radius?: number;
  /** Shown on an empty playlist. */
  icon: React.ComponentProps<typeof Ionicons>['name'];
  /** Used for the generated cover of a one-to-three song playlist. */
  name: string;
};

/**
 * A playlist's cover: a 2×2 mosaic of its first four different songs' covers
 * (album art where the file has it), one cover for a shorter playlist, or the
 * category icon when it is empty.
 */
export function PlaylistCover({ tracks, size, radius = Math.max(6, size * 0.1), icon, name }: Props) {
  const box = { width: size, height: size, borderRadius: radius };
  if (tracks.length === 0) {
    return (
      <View style={[styles.empty, box]}>
        <Ionicons name={icon} size={size * 0.38} color={colors.accent} />
      </View>
    );
  }
  // Prefer different artists, so the mosaic isn't four copies of one album.
  const picks: Track[] = [];
  for (const t of tracks) if (picks.length < 4 && !picks.some(p => p.artist === t.artist)) picks.push(t);
  for (const t of tracks) if (picks.length < 4 && !picks.includes(t)) picks.push(t);
  if (picks.length < 4) {
    return <Artwork track={picks[0]} seed={picks[0].artist} label={picks[0].title || name} size={size} radius={radius} />;
  }
  const half = size / 2;
  return (
    <View style={[styles.grid, box]} accessibilityLabel={`${name} cover`}>
      {picks.map(t => (
        <Artwork key={t.id} track={t} seed={t.artist} label={t.title} size={half} radius={0} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', overflow: 'hidden' },
});
