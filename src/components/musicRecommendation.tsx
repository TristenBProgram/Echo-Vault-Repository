import React, { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { MiniPlayer } from './MiniPlayer';
import { TrackRow } from './TrackRow';
import { Artwork } from './Artwork';
import { PageHero, heroStyles } from './PageHero';
import { WideShell } from './WideShell';
import { useWideWeb } from '../lib/useWideWeb';
import { wideLayout } from '../lib/wideLayout';
import { colors, spacing } from '../theme';
import type { Track } from '../types';
import type { RecommendationMode } from '../lib/recommendations';


const modes: { key: RecommendationMode; label: string; description: string }[] = [
  { key: 'personal', label: 'For you', description: 'A mix shaped by your recent listening and the songs you like.' },
  { key: 'discover', label: 'Discover', description: 'Rediscover downloads outside your last 20 distinct listens.' },
  { key: 'liked', label: 'Liked songs', description: 'Your liked songs, mixed across artists. Tap a heart below any recommendation to add one.' },
];

export default function MusicRecommendation() {
  const router = useRouter();
  const lib = useLibrary();
  const { playTracks, current, error: playbackError } = usePlayer();
  const [mode, setMode] = useState<RecommendationMode>('personal');
  const [variant, setVariant] = useState(0);
  const [previousFirstId, setPreviousFirstId] = useState<string>();
  const [showHidden, setShowHidden] = useState(false);
  const wide = useWideWeb();
  const { getRecommendations, recommendationPreferences: preferences } = lib;
  const recommendations = useMemo(
    () => getRecommendations({ mode, variant, previousFirstId }),
    [getRecommendations, mode, variant, previousFirstId],
  );
  const hidden = useMemo(() => {
    const hiddenIds = new Set(preferences.hiddenIds);
    return lib.tracks.filter(track => hiddenIds.has(track.id)).map(track => ({ track, reason: 'Hidden from recommendations' }));
  }, [lib.tracks, preferences.hiddenIds]);
  const items = showHidden ? hidden : recommendations;
  const tracks = useMemo(() => recommendations.map(item => item.track), [recommendations]);
  const liked = useMemo(() => new Set(preferences.likedIds), [preferences.likedIds]);
  const modeLabel = modes.find(item => item.key === mode)!.label;
  const emptyMessage = !lib.tracks.length
    ? 'Add music to your library to get your first recommendations.'
    : showHidden ? 'No hidden songs. You can hide a recommendation with the eye icon.'
      : mode === 'liked' ? 'No liked songs yet. Choose For you or Discover and tap a heart to add songs.'
        : mode === 'discover' ? 'No songs outside your recent rotation right now. Add music or try For you.'
          : 'All your available songs are hidden. Open Hidden songs to restore some.';

  const chooseMode = (key: RecommendationMode) => { setMode(key); setShowHidden(false); setPreviousFirstId(undefined); };
  const newMix = () => { setPreviousFirstId(recommendations[0]?.track.id); setVariant(value => value + 1); };
  const saveMix = () => {
    if (!tracks.length || showHidden) return;
    const baseName = `${modeLabel} mix`;
    const names = new Set(lib.playlists.map(playlist => playlist.name.toLocaleLowerCase()));
    let name = baseName;
    let suffix = 2;
    while (names.has(name.toLocaleLowerCase())) name = `${baseName} (${suffix++})`;
    lib.importPlaylist(name, 'Custom', tracks.map(track => track.id));
    router.navigate({ pathname: '/library', params: { tab: 'playlists' } });
  };
  const featureLinks = (
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" style={styles.chip} onPress={() => router.navigate('/library')}>
        <Ionicons name="library-outline" size={18} color={colors.text} />
        <Text style={styles.chipText}>Library</Text>
      </Pressable>
      <Pressable accessibilityRole="button" style={styles.chip} onPress={() => router.navigate('/quick-transfer')}>
        <Ionicons name="swap-horizontal" size={18} color={colors.text} />
        <Text style={styles.chipText}>QuickTransfer</Text>
      </Pressable>
    </View>
  );
  const importActions = (
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" style={styles.button} onPress={lib.importFiles}>
        <Text style={styles.buttonText}>Add from Files</Text>
      </Pressable>
      {lib.canScan && (
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: lib.scanning }} disabled={lib.scanning} style={styles.chip} onPress={lib.scan}>
          {lib.scanning && <ActivityIndicator color={colors.accent} />}
          <Text style={styles.chipText}>{lib.scanning ? 'Scanning…' : 'Scan music folder'}</Text>
        </Pressable>
      )}
    </View>
  );
  const notices = (
    <>
      {lib.notice && <Text accessibilityRole="alert" style={styles.body}>{lib.notice}</Text>}
      {playbackError && <Text accessibilityRole="alert" style={styles.body}>{playbackError}</Text>}
    </>
  );

  // Desktop layout: banner, mode tabs, then a two-column grid of picks.
  if (wide) {
    return (
      <WideShell page="for-you">
        <SafeAreaView style={styles.screen} edges={['top']}>
          {!lib.ready ? (
            <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
          ) : (
            <FlatList
              key="wide"
              data={items}
              numColumns={2}
              keyExtractor={item => item.track.id}
              style={{ flex: 1 }}
              contentContainerStyle={[wideLayout.column, { paddingBottom: spacing.xxl }]}
              columnWrapperStyle={styles.gridRow}
              ListHeaderComponent={
                <View>
                  <PageHero
                    icon="sparkles"
                    eyebrow="MADE FROM YOUR LIBRARY · WORKS OFFLINE"
                    title={showHidden ? 'Hidden songs' : modeLabel}
                    body={showHidden
                      ? 'Restore songs to include them in future mixes. Hiding never deletes files.'
                      : modes.find(item => item.key === mode)!.description}
                  >
                    {!showHidden && tracks.length > 0 && (
                      <Pressable accessibilityRole="button" accessibilityLabel="Play recommended mix" style={({ pressed }) => [heroStyles.play, pressed && { opacity: 0.85 }]} onPress={() => playTracks(tracks)}>
                        <Ionicons name="play" size={18} color="#1A0B06" />
                        <Text style={heroStyles.playText}>Play mix · {tracks.length} {tracks.length === 1 ? 'song' : 'songs'}</Text>
                      </Pressable>
                    )}
                    {!showHidden && tracks.length > 1 && (
                      <Pressable accessibilityRole="button" style={({ pressed }) => [heroStyles.ghost, pressed && { opacity: 0.8 }]} onPress={newMix}>
                        <Ionicons name="refresh" size={17} color="#FFFFFF" />
                        <Text style={heroStyles.ghostText}>New mix</Text>
                      </Pressable>
                    )}
                    {!showHidden && tracks.length > 0 && (
                      <Pressable accessibilityRole="button" style={heroStyles.ghost} onPress={saveMix}>
                        <Ionicons name="add" size={17} color="#FFFFFF" />
                        <Text style={heroStyles.ghostText}>Save as playlist</Text>
                      </Pressable>
                    )}
                  </PageHero>
                  <View style={styles.integration}>{featureLinks}{notices}</View>
                  <View style={styles.tabsRow}>
                    <View style={styles.controls}>
                      {modes.map(item => {
                        const on = !showHidden && mode === item.key;
                        return (
                          <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => chooseMode(item.key)} style={[styles.tab, on && styles.chipActive]}>
                            <Text style={on ? styles.buttonText : styles.chipText}>{item.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: showHidden }} style={[styles.tab, showHidden && styles.chipActive]} onPress={() => setShowHidden(value => !value)}>
                      <Ionicons name={showHidden ? 'arrow-back' : 'eye-off-outline'} size={16} color={showHidden ? colors.onAccent : colors.textDim} />
                      <Text style={showHidden ? styles.buttonText : styles.chipText}>{showHidden ? 'Back to mix' : `Hidden (${hidden.length})`}</Text>
                    </Pressable>
                  </View>
                </View>
              }
              renderItem={({ item, index }) => (
                <PickCard
                  track={item.track}
                  reason={item.reason}
                  playing={current?.id === item.track.id}
                  liked={liked.has(item.track.id)}
                  hiddenView={showHidden}
                  onPlay={() => showHidden ? playTracks([item.track]) : playTracks(tracks, index)}
                  onLike={() => lib.recommendationFeedback(item.track.id, 'like')}
                  onHide={() => lib.recommendationFeedback(item.track.id, 'hide')}
                  onRestore={() => lib.recommendationFeedback(item.track.id, 'restore')}
                />
              )}
              ListEmptyComponent={
                <View style={styles.emptyCard}>
                  <Ionicons name="sparkles-outline" size={34} color={colors.textDim} />
                  <Text style={[styles.body, { textAlign: 'center' }]}>{emptyMessage}</Text>
                  {!lib.tracks.length && importActions}
                </View>
              }
            />
          )}
          <MiniPlayer />
        </SafeAreaView>
      </WideShell>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={() => router.canGoBack() ? router.back() : router.replace('/')}
        hitSlop={12}
        style={styles.back}
      >
        <Ionicons name="chevron-back" size={28} color={colors.text} />
      </Pressable>
      {!lib.ready ? (
        <View style={styles.loading}><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.track.id}
          contentContainerStyle={{ paddingBottom: spacing.xl }}
          ListHeaderComponent={
            <View style={styles.header}>
              <Ionicons name="sparkles" size={40} color={colors.accent} />
              <Text style={styles.title} accessibilityRole="header">{showHidden ? 'Hidden songs' : modeLabel}</Text>
              <Text style={styles.body}>
                {showHidden
                  ? 'Restore songs here to include them in future recommendations. Hiding never deletes files or changes a mix already playing.'
                  : modes.find(item => item.key === mode)!.description}
              </Text>
              <Text style={styles.note}>Only your downloaded music. Recommendations work offline.</Text>
              {featureLinks}
              {notices}
              <View style={styles.controls}>
                {modes.map(item => (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !showHidden && mode === item.key }}
                    onPress={() => chooseMode(item.key)}
                    style={[styles.chip, !showHidden && mode === item.key && styles.chipActive]}
                  >
                    <Text style={!showHidden && mode === item.key ? styles.buttonText : styles.chipText}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.controls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showHidden }}
                  style={styles.chip}
                  onPress={() => setShowHidden(value => !value)}
                >
                  <Text style={styles.chipText}>{showHidden ? 'Back to mix' : `Hidden songs (${hidden.length})`}</Text>
                </Pressable>
                {!showHidden && tracks.length > 1 && (
                  <Pressable
                    accessibilityRole="button"
                    style={styles.chip}
                    onPress={newMix}
                  >
                    <Ionicons name="refresh" size={18} color={colors.text} />
                    <Text style={styles.chipText}>New mix</Text>
                  </Pressable>
                )}
              </View>
              {!showHidden && tracks.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Play recommended mix"
                  style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}
                  onPress={() => playTracks(tracks)}
                >
                  <Ionicons name="play" size={20} color={colors.onAccent} />
                  <Text style={styles.buttonText}>Play mix · {tracks.length} {tracks.length === 1 ? 'song' : 'songs'}</Text>
                </Pressable>
              )}
              {!showHidden && tracks.length > 0 && (
                <Pressable accessibilityRole="button" style={styles.chip} onPress={saveMix}>
                  <Ionicons name="add" size={18} color={colors.text} />
                  <Text style={styles.chipText}>Save as playlist</Text>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item, index }) => (
            <View style={styles.pick}>
              <TrackRow track={item.track} onPress={() => showHidden ? playTracks([item.track]) : playTracks(tracks, index)} />
              <View style={styles.feedback}>
                <Text style={styles.reason}>{item.reason}</Text>
                {showHidden ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Restore ${item.track.title} to recommendations`}
                    style={styles.feedbackButton}
                    onPress={() => lib.recommendationFeedback(item.track.id, 'restore')}
                  >
                    <Text style={styles.chipText}>Restore</Text>
                  </Pressable>
                ) : (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${liked.has(item.track.id) ? 'Unlike' : 'Like'} ${item.track.title}`}
                      accessibilityState={{ selected: liked.has(item.track.id) }}
                      style={styles.feedbackButton}
                      onPress={() => lib.recommendationFeedback(item.track.id, 'like')}
                    >
                      <Ionicons name={liked.has(item.track.id) ? 'heart' : 'heart-outline'} size={22} color={colors.accent} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Hide ${item.track.title} from recommendations`}
                      style={styles.feedbackButton}
                      onPress={() => lib.recommendationFeedback(item.track.id, 'hide')}
                    >
                      <Ionicons name="eye-off-outline" size={22} color={colors.textDim} />
                    </Pressable>
                  </>
                )}
              </View>
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.header}>
              <Text style={styles.body}>{emptyMessage}</Text>
              {!lib.tracks.length && importActions}
            </View>
          }
        />
      )}
      <MiniPlayer />
    </SafeAreaView>
  );
}

/** One recommendation on the desktop grid: song, why it was picked, and like/hide. */
function PickCard({ track, reason, playing, liked, hiddenView, onPlay, onLike, onHide, onRestore }: {
  track: Track; reason: string; playing: boolean; liked: boolean; hiddenView: boolean;
  onPlay: () => void; onLike: () => void; onHide: () => void; onRestore: () => void;
}) {
  const [hover, setHover] = useState(0);
  const enter = () => setHover(h => h + 1);
  const leave = () => setHover(h => Math.max(0, h - 1));
  // The play area and the like/hide buttons are siblings (a <button> may not contain another).
  return (
    <View style={styles.cardWrap}>
      <View style={[styles.card, hover > 0 && styles.cardHover, playing && styles.cardPlaying]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Play ${track.title} by ${track.artist}`}
          onPress={onPlay}
          onHoverIn={enter}
          onHoverOut={leave}
          style={({ pressed }) => [styles.cardMain, pressed && { opacity: 0.85 }]}
        >
          <Artwork track={track} seed={track.artist} label={track.title} size={64} radius={10} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.cardTitle, playing && { color: colors.accent }]} numberOfLines={1}>{track.title}</Text>
            <Text style={styles.cardArtist} numberOfLines={1}>{track.artist}</Text>
            <Text style={styles.cardReason} numberOfLines={1}>{reason}</Text>
          </View>
        </Pressable>
        {hiddenView ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Restore ${track.title} to recommendations`} onHoverIn={enter} onHoverOut={leave} style={styles.restore} onPress={onRestore}>
            <Text style={styles.chipText}>Restore</Text>
          </Pressable>
        ) : (
          <View style={styles.cardActions}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${liked ? 'Unlike' : 'Like'} ${track.title}`} accessibilityState={{ selected: liked }} onHoverIn={enter} onHoverOut={leave} style={styles.iconButton} onPress={onLike}>
              <Ionicons name={liked ? 'heart' : 'heart-outline'} size={20} color={colors.accent} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Hide ${track.title} from recommendations`} onHoverIn={enter} onHoverOut={leave} style={styles.iconButton} onPress={onHide}>
              <Ionicons name="eye-off-outline" size={20} color={colors.textDim} />
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  integration: { paddingHorizontal: spacing.lg, marginTop: spacing.md, gap: spacing.sm },
  // Desktop grid
  gridRow: { paddingHorizontal: spacing.lg - 6 },
  tabsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.md },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.lg, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.surfaceHigh },
  cardWrap: { width: '50%', padding: 6 },
  card: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    padding: spacing.sm + 2, borderRadius: 14,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  cardMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cardHover: { backgroundColor: colors.surfaceHigh },
  cardPlaying: { borderColor: 'rgba(255,107,74,0.55)' },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  cardArtist: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  cardActions: { flexDirection: 'row', alignItems: 'center' },
  iconButton: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 19 },
  restore: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: 999, backgroundColor: colors.surfaceHigh },
  emptyCard: { alignItems: 'center', gap: spacing.md, padding: spacing.xxl, marginHorizontal: spacing.lg, borderRadius: 18, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed' },
  screen: { flex: 1, backgroundColor: colors.bg },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  back: { alignSelf: 'flex-start', padding: spacing.md },
  header: { padding: spacing.lg, gap: spacing.md },
  title: { color: colors.text, fontSize: 32, fontWeight: '800' },
  body: { color: colors.textDim, fontSize: 15, lineHeight: 22 },
  note: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  button: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.accent, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 999,
  },
  buttonText: { color: colors.onAccent, fontSize: 15, fontWeight: '700' },
  pick: { paddingBottom: spacing.md },
  reason: { flex: 1, color: colors.accent, fontSize: 12 },
  cardReason: { color: colors.accent, fontSize: 12, marginTop: 4 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.lg, paddingVertical: 12, borderRadius: 24, backgroundColor: colors.surfaceHigh,
  },
  chipActive: { backgroundColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  feedback: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginLeft: 76, marginRight: spacing.lg },
  feedbackButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
});
