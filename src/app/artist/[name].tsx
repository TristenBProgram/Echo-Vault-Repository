import React from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { Artwork, paletteFor } from '../../components/Artwork';
import { TrackListHeader, TrackRow } from '../../components/TrackRow';
import { WideShell } from '../../components/WideShell';
import { useWideWeb } from '../../lib/useWideWeb';
import { wideLayout } from '../../lib/wideLayout';
import { MiniPlayer } from '../../components/MiniPlayer';
import { colors, spacing } from '../../theme';

export default function ArtistScreen() {
  const router = useRouter();
  const { name } = useLocalSearchParams<{ name: string }>();
  const lib = useLibrary();
  const { playTracks } = usePlayer();
  const wide = useWideWeb();

  const artist = lib.artists.find(a => a.name === name);
  const tracks = artist?.tracks ?? [];
  const [top] = paletteFor(name ?? '');

  return (
    <WideShell>
    <View style={styles.screen}>
      <LinearGradient colors={[top + '99', colors.bg]} style={StyleSheet.absoluteFill} locations={[0, 0.45]} />
      <SafeAreaView style={{ flex: 1 }} edges={['top']}>
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.back} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={28} color={colors.text} />
        </Pressable>

        <FlatList
          data={tracks}
          keyExtractor={t => t.id}
          contentContainerStyle={[{ paddingBottom: spacing.xl }, wide && wideLayout.column]}
          ListHeaderComponent={
            <>
            <View style={[styles.hero, wide && styles.heroWide]}>
              <Artwork track={tracks[0]} seed={name ?? ''} label={name ?? '?'} size={wide ? 200 : 180} round />
              <View style={wide && styles.heroText}>
              {wide && <Text style={styles.eyebrow}>ARTIST</Text>}
              <Text style={[styles.name, wide && styles.nameWide]} numberOfLines={2}>
                {name}
              </Text>
              <Text style={styles.sub}>
                {tracks.length} {tracks.length === 1 ? 'song' : 'songs'}
              </Text>
              <View style={styles.buttons}>
                <Pressable
                  style={({ pressed }) => [styles.play, pressed && { opacity: 0.85 }]}
                  onPress={() => playTracks(tracks, 0)}
                  accessibilityLabel={`Play ${name}`}
                >
                  <Ionicons name="play" size={26} color={colors.onAccent} style={{ marginLeft: 3 }} />
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.round, pressed && { opacity: 0.7 }]}
                  onPress={() => playTracks(tracks, 0, { shuffle: true })}
                  accessibilityLabel={`Shuffle ${name}`}
                >
                  <Ionicons name="shuffle" size={22} color={colors.text} />
                </Pressable>
              </View>
              </View>
            </View>
            {wide && tracks.length > 0 && <TrackListHeader numbered />}
            </>
          }
          renderItem={({ item, index }) => (
            <TrackRow track={item} number={index + 1} onPress={() => playTracks(tracks, index)} />
          )}
          ListEmptyComponent={<Text style={styles.empty}>No songs for this artist.</Text>}
        />
      </SafeAreaView>
      <SafeAreaView edges={['bottom']} style={{ backgroundColor: colors.bg }}>
        <MiniPlayer />
      </SafeAreaView>
    </View>
    </WideShell>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  back: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignSelf: 'flex-start' },
  hero: { alignItems: 'center', paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  name: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.lg,
    letterSpacing: -0.5,
  },
  sub: { color: colors.textDim, fontSize: 14, marginTop: spacing.xs },
  // Desktop: artwork beside the name, left-aligned like the other pages.
  heroWide: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xl + 8, paddingBottom: spacing.xl },
  heroText: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  eyebrow: { color: colors.textDim, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  nameWide: { fontSize: 52, letterSpacing: -1.5, textAlign: 'left', marginTop: spacing.xs },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginTop: spacing.lg },
  play: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  round: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: { color: colors.textDim, textAlign: 'center', marginTop: spacing.xl },
});
