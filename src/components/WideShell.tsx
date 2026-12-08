import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useWideWeb } from '../lib/useWideWeb';
import { colors } from '../theme';
import { WebSidebar, type SidebarPage } from './WebSidebar';

const TABS = [
  { key: 'index', name: 'index' },
  { key: 'library', name: 'library' },
];

/**
 * Keeps the desktop sidebar on pages that open on top of the tabs
 * (For you, QuickTransfer, artist pages), so the web app never loses its
 * navigation. On phones and narrow windows it renders the page unchanged.
 */
export function WideShell({ page, children }: { page?: SidebarPage; children: ReactNode }) {
  const wide = useWideWeb();
  const router = useRouter();
  if (!wide) return <>{children}</>;
  return (
    <View style={styles.row}>
      <WebSidebar
        tabs={TABS}
        activeKey=""
        activePage={page}
        onSelectTab={key => router.navigate(key === 'library' ? '/library' : '/')}
      />
      <View style={styles.main}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  main: { flex: 1, minWidth: 0 },
});
