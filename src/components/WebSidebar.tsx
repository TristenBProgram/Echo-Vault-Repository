import React from 'react';
import { Pressable, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useLibrary } from '../context/LibraryContext';
import { colors, spacing } from '../theme';
import { StorageModeBadge } from './StorageModeBadge';

/** Pressable state on the web also reports mouse hover (react-native-web). */
type WebPressState = PressableStateCallbackType & { hovered?: boolean };

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** Pages outside the tabs that have their own sidebar entry. */
export type SidebarPage = 'for-you' | 'quick-transfer';

type Props = {
  /** Tab routes in order, with which one is showing. */
  tabs: { key: string; name: string }[];
  activeKey: string;
  onSelectTab: (key: string) => void;
  /** Highlights For you or QuickTransfer when one of those pages is open. */
  activePage?: SidebarPage;
};

const TAB_LABELS: Record<string, { label: string; icon: IconName; iconActive: IconName }> = {
  index: { label: 'Home', icon: 'home-outline', iconActive: 'home' },
  library: { label: 'Library', icon: 'library-outline', iconActive: 'library' },
};

/**
 * Desktop navigation for the web version ("Midnight Glass"): the app's tabs
 * plus shortcuts to For you and QuickTransfer, down the left side of a wide
 * browser window. Phones and narrow windows keep the bottom tab bar.
 */
export function WebSidebar({ tabs, activeKey, onSelectTab, activePage }: Props) {
  const router = useRouter();
  const lib = useLibrary();

  return (
    <View style={styles.sidebar} role="navigation" aria-label="Main">
      <View style={styles.brand}>
        <View style={styles.logo}>
          <Ionicons name="musical-notes" size={18} color={colors.onAccent} />
        </View>
        <Text style={styles.brandText}>Echo Vault</Text>
      </View>

      <View style={styles.nav}>
        {tabs.map(tab => {
          const meta = TAB_LABELS[tab.name];
          if (!meta) return null;
          const active = tab.key === activeKey;
          return (
            <NavItem
              key={tab.key}
              label={meta.label}
              icon={active ? meta.iconActive : meta.icon}
              active={active}
              onPress={() => onSelectTab(tab.key)}
            />
          );
        })}
        <NavItem
          label="For you"
          icon={activePage === 'for-you' ? 'sparkles' : 'sparkles-outline'}
          active={activePage === 'for-you'}
          onPress={() => router.navigate('/recommendations')}
        />
        <NavItem
          label="QuickTransfer"
          icon="swap-horizontal"
          active={activePage === 'quick-transfer'}
          onPress={() => router.navigate('/quick-transfer')}
        />
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerHeading}>Your library</Text>
        <Text style={styles.footerText}>
          {lib.tracks.length} {lib.tracks.length === 1 ? 'song' : 'songs'} · {lib.playlists.length}{' '}
          {lib.playlists.length === 1 ? 'playlist' : 'playlists'}
        </Text>
        <StorageModeBadge style={styles.badge} />
      </View>
    </View>
  );
}

function NavItem({ label, icon, active, onPress }: { label: string; icon: IconName; active?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityState={{ selected: active }}
      style={state => {
        const { hovered, pressed } = state as WebPressState;
        return [styles.item, active && styles.itemActive, !active && hovered && styles.itemHover, pressed && { opacity: 0.85 }];
      }}
    >
      <Ionicons name={icon} size={20} color={active ? colors.text : colors.textDim} />
      <Text style={[styles.itemText, active && styles.itemTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sidebar: {
    width: 240,
    paddingVertical: spacing.xl + 4,
    paddingHorizontal: spacing.lg,
    gap: spacing.xl + 4,
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2, paddingHorizontal: spacing.sm },
  logo: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { color: colors.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.2 },
  nav: { gap: spacing.xs },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  itemActive: { backgroundColor: colors.surfaceHigh },
  itemHover: { backgroundColor: 'rgba(255,255,255,0.04)' },
  itemText: { color: colors.textDim, fontSize: 15, fontWeight: '600' },
  itemTextActive: { color: colors.text },
  footer: { marginTop: 'auto', paddingHorizontal: spacing.sm, gap: spacing.xs },
  footerHeading: { color: colors.textDim, fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  footerText: { color: colors.text, fontSize: 14 },
  badge: { marginTop: spacing.xs },
});
