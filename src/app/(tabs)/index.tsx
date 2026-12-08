import React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type PressableStateCallbackType } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { Shelf } from '../../components/Shelf';
import { Artwork } from '../../components/Artwork';
import { PlaylistCover } from '../../components/PlaylistCover';
import { HERO_GRADIENT } from '../../components/PageHero';
import { wideLayout } from '../../lib/wideLayout';
import type { Track } from '../../types';
import { MiniPlayer } from '../../components/MiniPlayer';
import { StorageModeBadge } from '../../components/StorageModeBadge';
import { colors, spacing } from '../../theme';
import { greeting } from '../../lib/format';
import { useWideWeb } from '../../lib/useWideWeb';

/** On the web a scan reads a folder the person picks; on Android it reads the phone. */
const isWeb = Platform.OS === 'web';

/** Pressable state on the web also reports mouse hover (react-native-web). */
type WebPressState = PressableStateCallbackType & { hovered?: boolean };

export default function HomeScreen() {
  const router = useRouter();
  const lib = useLibrary();
  const { playTracks, current } = usePlayer();
  // Wide browser windows get the desktop layout; phones are unchanged.
  const wide = useWideWeb();

  if (!lib.ready) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }

  if (lib.tracks.length === 0) return <EmptyState />;

  // The banner features the last song played, or the newest one.
  const resumeList = lib.recentlyPlayed.length ? lib.recentlyPlayed : lib.recentlyAdded.length ? lib.recentlyAdded : lib.tracks;
  const featured = resumeList[0];
  const resuming = lib.recentlyPlayed.length > 0;

  // Quick picks: recent plays first, topped up with recent additions.
  const picks: Track[] = [];
  for (const t of [...lib.recentlyPlayed, ...lib.recentlyAdded, ...lib.tracks]) {
    if (picks.length >= 6) break;
    if (!picks.some(p => p.id === t.id)) picks.push(t);
  }

  const openLibrary = (params: Record<string, string>) => router.navigate({ pathname: '/library', params });

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={[{ paddingBottom: spacing.xxl }, wide && wideLayout.column]}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.hello, wide && styles.helloWide]}>{greeting()}</Text>
            <Text style={styles.count}>
              {plural(lib.tracks.length, 'song')} · {plural(lib.artists.length, 'artist')} · {plural(lib.playlists.length, 'playlist')}
            </Text>
          </View>
          {lib.scanning && <ActivityIndicator color={colors.textDim} />}
        </View>
        {/* The sidebar shows where music is kept on wide windows. */}
        {!wide && <StorageModeBadge style={styles.badge} />}

        <LinearGradient
          colors={HERO_GRADIENT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, wide && styles.heroWide]}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.heroEyebrow}>{resuming ? 'PICK UP WHERE YOU LEFT OFF' : 'NEW IN YOUR LIBRARY'}</Text>
            <Text style={[styles.heroTitle, wide && styles.heroTitleWide]} numberOfLines={2}>{featured.title}</Text>
            <Text style={styles.heroArtist} numberOfLines={1}>{featured.artist}</Text>
            <View style={styles.heroActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Play ${featured.title}`}
                style={({ pressed }) => [styles.heroPlay, pressed && { opacity: 0.85 }]}
                onPress={() => playTracks(resumeList, 0)}
              >
                <Ionicons name={current?.id === featured.id ? 'volume-high' : 'play'} size={18} color="#1A0B06" />
                <Text style={styles.heroPlayText}>{current?.id === featured.id ? 'Playing' : 'Play'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [styles.heroGhost, pressed && { opacity: 0.8 }]}
                onPress={() => playTracks(lib.tracks, 0, { shuffle: true })}
              >
                <Ionicons name="shuffle" size={18} color="#FFFFFF" />
                <Text style={styles.heroGhostText}>Shuffle all</Text>
              </Pressable>
            </View>
          </View>
          {wide && (
            <View style={styles.heroArt}>
              <Artwork track={featured} seed={featured.artist} label={featured.title} size={168} radius={18} />
            </View>
          )}
        </LinearGradient>

        <View style={styles.pills}>
          <Pill icon="sparkles" label="For you" onPress={() => router.push('/recommendations')} />
          <Pill icon="swap-horizontal" label="QuickTransfer" onPress={() => router.push('/quick-transfer')} />
          <Pill
            icon={lib.canScan ? (isWeb ? 'folder-open' : 'refresh') : 'add'}
            label={lib.canScan ? (isWeb ? 'Scan a folder' : 'Rescan') : 'Add music'}
            onPress={lib.canScan ? lib.scan : lib.importFiles}
          />
        </View>

        {lib.notice && <Text style={styles.notice}>{lib.notice}</Text>}

        <Text style={styles.sectionTitle}>Quick picks</Text>
        <View style={styles.grid}>
          {picks.map((t, i) => (
            <QuickPick
              key={t.id}
              track={t}
              columns={wide ? 3 : 2}
              playing={current?.id === t.id}
              onPress={() => playTracks(picks, i)}
            />
          ))}
        </View>

        <Shelf
          title="Your playlists"
          action={lib.playlists.length ? { label: 'See all', onPress: () => openLibrary({ tab: 'playlists' }) } : undefined}
          items={[
            {
              key: '__new',
              title: 'New playlist',
              subtitle: 'Make a mix',
              seed: '',
              icon: 'add',
              onPress: () => openLibrary({ create: '1' }),
            },
            ...lib.playlists.map(pl => ({
              key: pl.id,
              renderCover: (size: number) => (
                <PlaylistCover tracks={lib.getTracksForPlaylist(pl.id)} size={size} radius={8} icon="list" name={pl.name} />
              ),
              title: pl.name,
              subtitle: `${pl.category} · ${plural(pl.trackIds.length, 'song')}`,
              seed: pl.name,
              onPress: () => openLibrary({ playlist: pl.id }),
            })),
          ]}
        />
        <Shelf
          title="Recently added"
          items={lib.recentlyAdded.map((t, i, list) => ({
            key: t.id,
            track: t,
            title: t.title,
            subtitle: t.artist,
            seed: t.artist,
            onPress: () => playTracks(list, i),
          }))}
        />
        <Shelf
          title="Your artists"
          round
          items={lib.artists.slice(0, 15).map(a => ({
            key: a.name,
            track: a.tracks[0],
            title: a.name,
            subtitle: plural(a.tracks.length, 'song'),
            seed: a.name,
            onPress: () => router.push({ pathname: '/artist/[name]', params: { name: a.name } }),
          }))}
        />
      </ScrollView>
      <MiniPlayer />
    </SafeAreaView>
  );
}

function plural(n: number, word: string) {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/** A small rounded shortcut button. */
function Pill({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={state => {
        const { hovered, pressed } = state as WebPressState;
        return [styles.pill, hovered && styles.pillHover, pressed && { opacity: 0.8 }];
      }}
    >
      <Ionicons name={icon} size={16} color={colors.accent} />
      <Text style={styles.pillText}>{label}</Text>
    </Pressable>
  );
}

/** A compact song tile for the Quick picks grid. */
function QuickPick({ track, columns, playing, onPress }: { track: Track; columns: number; playing: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Play ${track.title} by ${track.artist}`}
      onPress={onPress}
      style={state => {
        const { hovered, pressed } = state as WebPressState;
        return [
          styles.pick,
          { width: `${100 / columns}%` },
          pressed && { opacity: 0.8 },
          hovered && styles.pickHover,
        ];
      }}
    >
      {state => (
        <View style={[styles.pickInner, (state as WebPressState).hovered && styles.pickInnerHover]}>
          <Artwork track={track} seed={track.artist} label={track.title} size={56} radius={8} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.pickTitle, playing && { color: colors.accent }]} numberOfLines={1}>{track.title}</Text>
            <Text style={styles.pickSub} numberOfLines={1}>{track.artist}</Text>
          </View>
          {playing ? (
            <Ionicons name="volume-high" size={16} color={colors.accent} />
          ) : (
            (state as WebPressState).hovered && (
              <View style={styles.pickPlay}>
                <Ionicons name="play" size={14} color={colors.onAccent} style={{ marginLeft: 2 }} />
              </View>
            )
          )}
        </View>
      )}
    </Pressable>
  );
}

function EmptyState() {
  const router = useRouter();
  const lib = useLibrary();
  return (
    <SafeAreaView style={[styles.screen, styles.center, { padding: spacing.xl }]}>
      <View style={styles.emptyIcon}>
        <Ionicons name="musical-notes" size={44} color={colors.accent} />
      </View>
      <Text style={styles.emptyTitle}>Your music, streaming-style</Text>
      <StorageModeBadge style={{ marginTop: spacing.sm }} />
      <Text style={styles.emptyBody}>
        {lib.canScan
          ? isWeb
            ? 'Pick a music folder on your computer and I’ll turn its songs into your own streaming library.'
            : 'I’ll look through this phone for songs and turn them into your own streaming library.'
          : isWeb
            ? 'Pick songs from your computer and I’ll turn them into your own streaming library.'
            : 'Pick songs from the Files app (iCloud Drive, Downloads, AirDrop) and I’ll turn them into your own streaming library.'}
      </Text>

      {lib.canScan && (
        <Pressable style={({ pressed }) => [styles.primary, styles.wide, pressed && { opacity: 0.85 }]} onPress={lib.scan}>
          {lib.scanning ? (
            <ActivityIndicator color={colors.onAccent} />
          ) : (
            <>
              <Ionicons name="search" size={20} color={colors.onAccent} />
              <Text style={styles.primaryText}>{isWeb ? 'Scan a folder' : 'Scan my phone'}</Text>
            </>
          )}
        </Pressable>
      )}
      <Pressable
        style={({ pressed }) => [lib.canScan ? styles.secondary : styles.primary, styles.wide, pressed && { opacity: 0.8 }]}
        onPress={lib.importFiles}
      >
        <Ionicons name="folder-open" size={20} color={lib.canScan ? colors.text : colors.onAccent} />
        <Text style={lib.canScan ? styles.secondaryText : styles.primaryText}>Add from Files</Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open QuickTransfer"
        style={({ pressed }) => [styles.secondary, styles.wide, pressed && { opacity: 0.8 }]}
        onPress={() => router.push('/quick-transfer')}
      >
        <Ionicons name="swap-horizontal" size={20} color={colors.text} />
        <Text style={styles.secondaryText}>QuickTransfer · convert to MP3</Text>
      </Pressable>

      {lib.notice && <Text style={[styles.notice, { textAlign: 'center' }]}>{lib.notice}</Text>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  hello: { color: colors.text, fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  badge: { paddingHorizontal: spacing.lg, marginTop: spacing.xs },
  count: { color: colors.textDim, fontSize: 14, marginTop: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  primaryText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceHigh,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 999,
  },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  wide: { alignSelf: 'stretch', marginTop: spacing.md },
  notice: { color: colors.textDim, fontSize: 13, paddingHorizontal: spacing.lg, marginTop: spacing.md },
  // Banner
  hero: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xl,
    marginHorizontal: spacing.lg, marginTop: spacing.lg,
    padding: spacing.xl, borderRadius: 22, overflow: 'hidden',
  },
  heroWide: { padding: spacing.xl + 12, borderRadius: 28, marginTop: spacing.md },
  heroEyebrow: { color: 'rgba(255,255,255,0.78)', fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  heroTitle: { color: '#FFFFFF', fontSize: 26, fontWeight: '800', letterSpacing: -0.6, marginTop: spacing.sm },
  heroTitleWide: { fontSize: 40, letterSpacing: -1.2 },
  heroArtist: { color: 'rgba(255,255,255,0.85)', fontSize: 15, fontWeight: '600', marginTop: spacing.xs },
  heroActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm + 2, marginTop: spacing.lg },
  heroPlay: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: '#FFFFFF', paddingVertical: 11, paddingHorizontal: 20, borderRadius: 999,
  },
  heroPlayText: { color: '#1A0B06', fontSize: 15, fontWeight: '800' },
  heroGhost: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: 'rgba(255,255,255,0.16)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.28)',
    paddingVertical: 10, paddingHorizontal: 18, borderRadius: 999,
  },
  heroGhostText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  heroArt: { shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, transform: [{ rotate: '4deg' }] },
  // Shortcut pills
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  pillHover: { backgroundColor: colors.surfaceHigh },
  pillText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  // Quick picks
  sectionTitle: { color: colors.text, fontSize: 21, fontWeight: '700', paddingHorizontal: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: spacing.lg - 5 },
  pick: { padding: 5 },
  pickHover: {},
  pickInner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    backgroundColor: colors.surface, borderRadius: 10, overflow: 'hidden', paddingRight: spacing.md,
  },
  pickInnerHover: { backgroundColor: colors.surfaceHigh },
  pickTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  pickSub: { color: colors.textDim, fontSize: 12, marginTop: 2 },
  pickPlay: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  // Desktop web layout (wide browser windows only).
  helloWide: { fontSize: 40, letterSpacing: -1.2 },
  emptyIcon: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xl,
  },
  emptyTitle: { color: colors.text, fontSize: 24, fontWeight: '800', textAlign: 'center' },
  emptyBody: {
    color: colors.textDim,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.xl,
  },
});
