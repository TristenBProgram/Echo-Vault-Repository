import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { colors, spacing } from '../theme';
import { usePlayer } from '../context/PlayerContext';
import { formatTime } from '../lib/format';
import { useWideWeb } from '../lib/useWideWeb';
import { Artwork } from './Artwork';

/**
 * The "now playing" bar that sits above the tabs. Tap it to open the full player.
 * In a wide browser window it becomes a desktop player bar with full controls.
 */
export function MiniPlayer() {
  const wide = useWideWeb();
  return wide ? <PlayerBar /> : <CompactPlayer />;
}

const useNativeDriver = Platform.OS !== 'web';

/** Slides the player up from the bottom when music starts. */
function useSlideUp(visible: boolean) {
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!visible) {
      v.setValue(1);
      return;
    }
    Animated.timing(v, { toValue: 0, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver }).start();
  }, [visible, v]);
  return { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, 90] }) }] };
}

/** Slides the song's artwork and title in from the right each time the song changes. */
function useSongSlide(songId: string | undefined) {
  const v = useRef(new Animated.Value(0)).current;
  const first = useRef(true);
  useEffect(() => {
    if (!songId) return;
    // The bar's own slide-up covers the first song.
    if (first.current) {
      first.current = false;
      return;
    }
    v.setValue(1);
    Animated.timing(v, { toValue: 0, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver }).start();
  }, [songId, v]);
  return { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, 48] }) }] };
}

function CompactPlayer() {
  const router = useRouter();
  const { current, isPlaying, position, duration, togglePlay, next } = usePlayer();
  const slideUp = useSlideUp(!!current);
  const songSlide = useSongSlide(current?.id);
  if (!current) return null;

  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  return (
    <Animated.View style={[styles.wrap, slideUp]}>
      <Pressable style={styles.card} onPress={() => router.push('/player')}>
        <Animated.View style={[styles.song, songSlide]}>
          <Artwork track={current} seed={current.artist} label={current.title} size={40} radius={6} />
          <View style={styles.text}>
            <Text style={styles.title} numberOfLines={1}>
              {current.title}
            </Text>
            <Text style={styles.artist} numberOfLines={1}>
              {current.artist}
            </Text>
          </View>
        </Animated.View>
        <Pressable onPress={togglePlay} hitSlop={10} style={styles.btn} accessibilityLabel={isPlaying ? 'Pause' : 'Play'}>
          <Ionicons name={isPlaying ? 'pause' : 'play'} size={26} color={colors.text} />
        </Pressable>
        <Pressable onPress={next} hitSlop={10} style={styles.btn} accessibilityLabel="Next song">
          <Ionicons name="play-skip-forward" size={22} color={colors.text} />
        </Pressable>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${progress * 100}%` }]} />
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** Desktop player bar: song on the left, transport and progress in the middle, volume on the right. */
function PlayerBar() {
  const router = useRouter();
  const p = usePlayer();
  const slideUp = useSlideUp(!!p.current);
  const songSlide = useSongSlide(p.current?.id);
  // While dragging the song position, show the time under the pointer.
  const [scrub, setScrub] = useState<number | null>(null);
  if (!p.current) return null;

  const progress = p.duration > 0 ? Math.min(1, p.position / p.duration) : 0;
  const volume = p.muted ? 0 : p.volume;

  return (
    <Animated.View style={[bar.wrap, slideUp]}>
      <Pressable
        style={bar.songPress}
        onPress={() => router.push('/player')}
        accessibilityRole="button"
        accessibilityLabel={`Open player: ${p.current.title} by ${p.current.artist}`}
      >
        <Animated.View style={[bar.song, songSlide]}>
          <Artwork track={p.current} seed={p.current.artist} label={p.current.title} size={52} radius={10} />
          <View style={styles.text}>
            <Text style={bar.title} numberOfLines={1}>{p.current.title}</Text>
            <Text style={bar.artist} numberOfLines={1}>{p.current.artist}</Text>
          </View>
        </Animated.View>
      </Pressable>

      <View style={bar.center}>
        <View style={bar.controls}>
          <IconButton label={p.shuffle ? 'Shuffle on' : 'Shuffle off'} icon="shuffle" size={18} active={p.shuffle} onPress={p.toggleShuffle} />
          <IconButton label="Previous song" icon="play-skip-back" size={20} onPress={p.previous} />
          <Pressable onPress={p.togglePlay} accessibilityRole="button" accessibilityLabel={p.isPlaying ? 'Pause' : 'Play'} style={({ pressed }) => [bar.play, pressed && { opacity: 0.85 }]}>
            <Ionicons name={p.isPlaying ? 'pause' : 'play'} size={20} color={colors.bg} style={!p.isPlaying && { marginLeft: 2 }} />
          </Pressable>
          <IconButton label="Next song" icon="play-skip-forward" size={20} onPress={p.next} />
          <IconButton
            label={p.repeat === 'off' ? 'Repeat off' : p.repeat === 'one' ? 'Repeat one' : 'Repeat all'}
            icon={p.repeat === 'one' ? 'repeat-outline' : 'repeat'}
            size={18}
            active={p.repeat !== 'off'}
            onPress={p.cycleRepeat}
          />
        </View>
        <View style={bar.progressRow}>
          <Text style={bar.time}>{formatTime(scrub != null ? scrub * p.duration : p.position)}</Text>
          <Slider value={progress} label="Song position" onScrub={setScrub} onChange={v => p.duration > 0 && p.seek(v * p.duration)} />
          <Text style={bar.time}>{formatTime(p.duration)}</Text>
        </View>
      </View>

      <View style={bar.right}>
        <IconButton label={p.muted ? 'Unmute' : 'Mute'} icon={volume === 0 ? 'volume-mute' : 'volume-medium'} size={18} onPress={p.toggleMute} />
        <View style={{ width: 110 }}>
          <Slider value={volume} label="Volume" live onChange={p.setVolume} fill={colors.text} />
        </View>
      </View>
    </Animated.View>
  );
}

function IconButton({ label, icon, size, active, onPress }: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  size: number;
  active?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={({ pressed }) => [bar.icon, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={size} color={active ? colors.accent : colors.textDim} />
    </Pressable>
  );
}

/**
 * A thin bar you can click or drag to set a value between 0 and 1. Positions
 * are measured against the whole bar in window coordinates, so clicking on the
 * filled part or the thumb lands in the right place. Arrow keys / screen
 * reader increment and decrement move it by 5%.
 */
function Slider({ value, label, onChange, onScrub, live, fill = colors.accent }: {
  value: number;
  label: string;
  onChange: (v: number) => void;
  /** Called with the value under the pointer while dragging, and null when done. */
  onScrub?: (v: number | null) => void;
  /** Apply the value continuously while dragging (volume), not only on release (song position). */
  live?: boolean;
  fill?: string;
}) {
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const box = useRef({ x: 0, w: 0 });
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState(false);

  const measure = () => ref.current?.measureInWindow((x, _y, w) => { box.current = { x, w }; });
  const valueAt = (pageX: number) => {
    const { x, w } = box.current;
    return w > 0 ? Math.max(0, Math.min(1, (pageX - x) / w)) : value;
  };
  const update = (v: number) => {
    setDrag(v);
    onScrub?.(v);
    if (live) onChange(v);
  };
  const finish = (v: number | null) => {
    setDrag(null);
    onScrub?.(null);
    if (v != null) onChange(v);
  };

  const shown = drag ?? value;
  const active = hover || drag != null;
  return (
    <View
      ref={ref}
      onLayout={measure}
      style={bar.slider}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={e => { measure(); update(valueAt(e.nativeEvent.pageX)); }}
      onResponderMove={e => update(valueAt(e.nativeEvent.pageX))}
      onResponderRelease={e => finish(valueAt(e.nativeEvent.pageX))}
      onResponderTerminate={() => finish(null)}
      // Hover only exists on the web; these props are ignored on phones.
      {...({ onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) } as object)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(shown * 100) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => onChange(Math.max(0, Math.min(1, value + (e.nativeEvent.actionName === 'increment' ? 0.05 : -0.05))))}
    >
      <View style={[bar.sliderTrack, active && bar.sliderTrackActive]}>
        <View style={[bar.sliderFill, active && bar.sliderTrackActive, { width: `${shown * 100}%`, backgroundColor: fill }]} />
      </View>
      {active && <View pointerEvents="none" style={[bar.thumb, { left: `${shown * 100}%` }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.sm, paddingBottom: spacing.xs, backgroundColor: colors.bg },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 10,
    padding: spacing.sm,
    overflow: 'hidden',
  },
  song: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  text: { flex: 1, minWidth: 0 },
  title: { color: colors.text, fontSize: 14, fontWeight: '600' },
  artist: { color: colors.textDim, fontSize: 12, marginTop: 1 },
  btn: { padding: 4 },
  track: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    bottom: 0,
    height: 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  fill: { height: 2, backgroundColor: colors.text },
});

const bar = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  songPress: { flex: 1, minWidth: 0, overflow: 'hidden' },
  song: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { color: colors.text, fontSize: 15, fontWeight: '700' },
  artist: { color: colors.textDim, fontSize: 13, marginTop: 2 },
  center: { flex: 2, minWidth: 0, alignItems: 'center', gap: 6 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  icon: { padding: 6 },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  progressRow: { width: '100%', maxWidth: 560, flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2 },
  time: { color: colors.textDim, fontSize: 12, minWidth: 34, textAlign: 'center' },
  right: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.sm },
  slider: { flex: 1, paddingVertical: 10, justifyContent: 'center', cursor: 'pointer' } as object,
  sliderTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden' },
  sliderTrackActive: { height: 6, borderRadius: 3 },
  sliderFill: { height: 4, borderRadius: 2 },
  thumb: { position: 'absolute', width: 14, height: 14, borderRadius: 7, marginLeft: -7, backgroundColor: '#FFFFFF', top: '50%', marginTop: -7 },
});
