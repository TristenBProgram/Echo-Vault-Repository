import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import type { Track } from '../types';
import { useCoverArt } from '../lib/useCoverArt';
import { hashString } from '../lib/format';

const PALETTES: [string, string][] = [
  ['#FF6B4A', '#6E1A35'],
  ['#5B8CFF', '#1B2470'],
  ['#2ED3A6', '#0C4558'],
  ['#FFC145', '#9C3018'],
  ['#C86BFA', '#371866'],
  ['#FF5FA2', '#46113D'],
  ['#4AD6FF', '#103A66'],
  ['#B8E04A', '#2A5418'],
  ['#FF8A3D', '#5A1F0E'],
  ['#8C7BFF', '#22184F'],
];

export function paletteFor(seed: string): [string, string] {
  return PALETTES[hashString(seed) % PALETTES.length];
}

type Props = {
  /** Same seed = same colors, so an artist always looks the same. */
  seed: string;
  label: string;
  size: number;
  round?: boolean;
  radius?: number;
  /** When given, the song's embedded album art is shown if it has any. */
  track?: Track;
};

/**
 * Cover art. Shows the song's embedded album art when `track` is given and
 * the file has a picture; otherwise a generated cover: a gradient picked from
 * the seed with the first letter of the label.
 */
export function Artwork({ seed, label, size, round, radius, track }: Props) {
  const cover = useCoverArt(track);
  const colors = paletteFor(seed);
  const letter = (label.trim()[0] ?? '♪').toUpperCase();
  const borderRadius = round ? size / 2 : radius ?? Math.max(4, size * 0.08);
  if (cover) {
    return (
      <Image
        source={{ uri: cover }}
        style={[styles.image, { width: size, height: size, borderRadius }]}
        contentFit="cover"
        transition={160}
        accessibilityLabel={`Cover art for ${label}`}
      />
    );
  }
  return (
    <LinearGradient
      colors={colors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        styles.box,
        { width: size, height: size, borderRadius },
      ]}
    >
      <Text style={[styles.letter, { fontSize: size * 0.42 }]} numberOfLines={1}>
        {letter}
      </Text>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { backgroundColor: 'rgba(255,255,255,0.06)' },
  letter: { color: 'rgba(255,255,255,0.92)', fontWeight: '800' },
});
