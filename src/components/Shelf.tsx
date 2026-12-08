import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, spacing } from '../theme';
import { Artwork } from './Artwork';
import { useWideWeb } from '../lib/useWideWeb';
import type { Track } from '../types';

/** Padding around each card in wide windows, where it highlights on hover. */
const CARD_PAD = 10;

/** Pressable state on the web also reports mouse hover (react-native-web). */
type WebPressState = PressableStateCallbackType & { hovered?: boolean };

export type ShelfItem = {
  key: string;
  title: string;
  subtitle: string;
  seed: string;
  onPress: () => void;
  /** Show this icon on a plain tile instead of generated artwork (e.g. "New playlist"). */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** Song whose album art to show, if it has any. */
  track?: Track;
  /** Draws a custom cover at the given size (e.g. a playlist mosaic). */
  renderCover?: (size: number) => React.ReactNode;
};

type Props = {
  title: string;
  items: ShelfItem[];
  round?: boolean;
  /** A small link to the right of the title, such as "See all". */
  action?: { label: string; onPress: () => void };
};

/** A titled, horizontally scrolling row of cards, like the rows on a streaming home screen. */
export function Shelf({ title, items, round, action }: Props) {
  // Bigger cards and a visible scrollbar (no swipe with a mouse) in wide browser windows.
  const wide = useWideWeb();
  if (!items.length) return null;
  const size = round ? (wide ? 140 : 120) : (wide ? 172 : 140);
  return (
    <View style={styles.section}>
      <View style={styles.headingRow}>
        <Text style={styles.heading}>{title}</Text>
        {action && (
          <Pressable onPress={action.onPress} hitSlop={8} accessibilityRole="link">
            <Text style={styles.action}>{action.label}</Text>
          </Pressable>
        )}
      </View>
      <FlatList
        horizontal
        data={items}
        keyExtractor={i => i.key}
        showsHorizontalScrollIndicator={wide}
        contentContainerStyle={[styles.list, wide && styles.listWide]}
        renderItem={({ item }) => (
          <Pressable
            onPress={item.onPress}
            accessibilityRole="button"
            accessibilityLabel={item.subtitle ? `${item.title}, ${item.subtitle}` : item.title}
            style={state => {
              const { hovered, pressed } = state as WebPressState;
              return [
                { width: wide ? size + CARD_PAD * 2 : size },
                wide && styles.card,
                wide && hovered && styles.cardHover,
                pressed && { opacity: 0.7 },
              ];
            }}
          >
            {item.renderCover ? (
              item.renderCover(size)
            ) : item.icon ? (
              <View style={[styles.iconTile, { width: size, height: size }, round && { borderRadius: size / 2 }]}>
                <Ionicons name={item.icon} size={size / 3.5} color={colors.accent} />
              </View>
            ) : (
              <Artwork track={item.track} seed={item.seed} label={item.title} size={size} round={round} />
            )}
            <Text style={[styles.title, round && styles.center]} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={[styles.sub, round && styles.center]} numberOfLines={1}>
              {item.subtitle}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.xl },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  heading: { color: colors.text, fontSize: 21, fontWeight: '700' },
  action: { color: colors.textDim, fontSize: 13, fontWeight: '700', letterSpacing: 0.4 },
  list: { paddingHorizontal: spacing.lg, gap: spacing.lg },
  listWide: { gap: spacing.xs, paddingHorizontal: spacing.lg - CARD_PAD, paddingBottom: spacing.md },
  card: { padding: CARD_PAD, borderRadius: 14 },
  cardHover: { backgroundColor: colors.surfaceHigh, transform: [{ translateY: -3 }] },
  iconTile: {
    borderRadius: 8,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: colors.text, fontSize: 14, fontWeight: '600', marginTop: spacing.sm },
  sub: { color: colors.textDim, fontSize: 12, marginTop: 2 },
  center: { textAlign: 'center' },
});
