import React, { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { spacing } from '../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Banner colours shared by Home, For you and QuickTransfer on the web. */
export const HERO_GRADIENT = ['#FF6B4A', '#B33A5B', '#3A1C4F'] as const;

type Props = {
  eyebrow: string;
  title: string;
  body?: string;
  icon?: IconName;
  /** Buttons under the text (use HeroButton). */
  children?: ReactNode;
  /** Shown on the right, e.g. artwork. */
  aside?: ReactNode;
};

/** The coral gradient banner at the top of each desktop page. */
export function PageHero({ eyebrow, title, body, icon, children, aside }: Props) {
  return (
    <LinearGradient colors={HERO_GRADIENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.eyebrowRow}>
          {icon && <Ionicons name={icon} size={14} color="rgba(255,255,255,0.85)" />}
          <Text style={styles.eyebrow}>{eyebrow}</Text>
        </View>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>{title}</Text>
        {body ? <Text style={styles.body}>{body}</Text> : null}
        {children ? <View style={styles.actions}>{children}</View> : null}
      </View>
      {aside}
    </LinearGradient>
  );
}

export const heroStyles = StyleSheet.create({
  play: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: '#FFFFFF', paddingVertical: 11, paddingHorizontal: 20, borderRadius: 999,
  },
  playText: { color: '#1A0B06', fontSize: 15, fontWeight: '800' },
  ghost: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)',
    paddingVertical: 10, paddingHorizontal: 18, borderRadius: 999,
  },
  ghostText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});

const styles = StyleSheet.create({
  hero: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xl,
    marginHorizontal: spacing.lg, marginTop: spacing.md,
    padding: spacing.xl + 12, borderRadius: 28, overflow: 'hidden',
  },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  eyebrow: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: '#FFFFFF', fontSize: 40, fontWeight: '800', letterSpacing: -1.2, marginTop: spacing.sm },
  body: { color: 'rgba(255,255,255,0.88)', fontSize: 15, lineHeight: 22, marginTop: spacing.sm, maxWidth: 620 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm + 2, marginTop: spacing.lg },
});
