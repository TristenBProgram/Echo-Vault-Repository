import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Track } from '../types';
import { colors, spacing } from '../theme';
import { formatTime } from '../lib/format';
import { useWideWeb } from '../lib/useWideWeb';
import { usePlayer } from '../context/PlayerContext';
import { Artwork } from './Artwork';

type Props = {
  track: Track;
  onPress: () => void;
  onLongPress?: () => void;
  /** Show a number instead of artwork (used on artist pages). */
  number?: number;
};

export function TrackRow(props: Props) {
  const wide = useWideWeb();
  return wide ? <WideTrackRow {...props} /> : <CompactTrackRow {...props} />;
}

function CompactTrackRow({ track, onPress, onLongPress, number }: Props) {
  const { current, isPlaying } = usePlayer();
  const active = current?.id === track.id;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {number != null ? (
        <View style={styles.number}>
          {active ? (
            <Ionicons name={isPlaying ? 'volume-high' : 'pause'} size={16} color={colors.accent} />
          ) : (
            <Text style={styles.numberText}>{number}</Text>
          )}
        </View>
      ) : (
        <Artwork track={track} seed={track.artist} label={track.title} size={48} />
      )}
      <View style={styles.text}>
        <Text style={[styles.title, active && { color: colors.accent }]} numberOfLines={1}>
          {track.title}
        </Text>
        <Text style={styles.sub} numberOfLines={1}>
          {track.artist}
          {track.duration > 0 ? `  ·  ${formatTime(track.duration)}` : ''}
        </Text>
      </View>
      {active && number == null && (
        <Ionicons name={isPlaying ? 'volume-high' : 'pause'} size={18} color={colors.accent} />
      )}
    </Pressable>
  );
}

/**
 * Desktop row (wide browser windows): title, artist and time in columns, a
 * hover highlight, and a visible remove button instead of press-and-hold.
 */
function WideTrackRow({ track, onPress, onLongPress, number }: Props) {
  const { current, isPlaying } = usePlayer();
  const active = current?.id === track.id;
  // The row highlights while the pointer is over any part of it, including the remove button.
  const [hover, setHover] = useState(0);
  const enter = () => setHover(h => h + 1);
  const leave = () => setHover(h => Math.max(0, h - 1));

  // The play button and the remove button are siblings (a <button> may not contain another).
  return (
    <View style={[wide.row, hover > 0 && wide.hover, active && wide.active]}>
      <Pressable
        onPress={onPress}
        onHoverIn={enter}
        onHoverOut={leave}
        accessibilityRole="button"
        accessibilityLabel={`Play ${track.title} by ${track.artist}`}
        style={({ pressed }) => [wide.main, pressed && { opacity: 0.85 }]}
      >
        {number != null && (
          <View style={styles.number}>
            {active ? (
              <Ionicons name={isPlaying ? 'volume-high' : 'pause'} size={16} color={colors.accent} />
            ) : (
              <Text style={styles.numberText}>{number}</Text>
            )}
          </View>
        )}
        <View style={wide.titleCell}>
          {number == null && <Artwork track={track} seed={track.artist} label={track.title} size={44} radius={8} />}
          <View style={styles.text}>
            <Text style={[wide.title, active && { color: colors.accent }]} numberOfLines={1}>{track.title}</Text>
          </View>
          {active && number == null && <Ionicons name={isPlaying ? 'volume-high' : 'pause'} size={16} color={colors.accent} />}
        </View>
        <Text style={wide.artist} numberOfLines={1}>{track.artist}</Text>
        <Text style={wide.time}>{track.duration > 0 ? formatTime(track.duration) : '–'}</Text>
      </Pressable>
      <View style={wide.actions}>
        {onLongPress && (
          <Pressable
            onPress={onLongPress}
            onHoverIn={enter}
            onHoverOut={leave}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${track.title}`}
            hitSlop={6}
            style={({ pressed }) => [wide.remove, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="trash-outline" size={17} color={colors.textDim} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Column headings that line up with the desktop song rows. */
export function TrackListHeader({ numbered }: { numbered?: boolean }) {
  return (
    <View style={[wide.row, wide.headerRow]}>
      {numbered && <Text style={[wide.headerText, styles.number, { textAlign: 'center' }]}>#</Text>}
      <Text style={[wide.headerText, wide.titleCell]}>Title</Text>
      <Text style={[wide.headerText, wide.artist]}>Artist</Text>
      <Text style={[wide.headerText, wide.time]}>Time</Text>
      <View style={wide.actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  pressed: { backgroundColor: colors.surface },
  number: { width: 28, alignItems: 'center' },
  numberText: { color: colors.textDim, fontSize: 15, fontVariant: ['tabular-nums'] },
  text: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 16, fontWeight: '500' },
  sub: { color: colors.textDim, fontSize: 13, marginTop: 2 },
});

const wide = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginHorizontal: spacing.sm,
    borderRadius: 10,
  },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  hover: { backgroundColor: colors.surfaceHigh },
  active: { backgroundColor: 'rgba(255,107,74,0.08)' },
  titleCell: { flex: 3, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  artist: { flex: 2, minWidth: 0, color: colors.textDim, fontSize: 14 },
  time: { width: 56, color: colors.textDim, fontSize: 14, textAlign: 'right', fontVariant: ['tabular-nums'] },
  actions: { width: 32, alignItems: 'flex-end' },
  remove: { padding: 4 },
  headerRow: { paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, borderRadius: 0, marginBottom: spacing.xs },
  headerText: { color: colors.textDim, fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
});
