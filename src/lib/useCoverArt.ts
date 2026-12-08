import { useEffect, useState } from 'react';
import type { Track } from '../types';
import { extractCoverArt } from './coverArt';
import { cachedCover, openTrackBytes, saveCover } from './coverSource';

/**
 * Album art for a track, read from the song file the first time it is needed
 * and remembered for the rest of the session (and, on phones, in the cache).
 * Returns null while loading and for songs with no embedded art, so callers
 * keep showing the generated artwork.
 */

const known = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();
const queue: (() => void)[] = [];
let running = 0;
/** Only a few files are read at once, so a long list never floods storage. */
const MAX_PARALLEL = 3;

function keyOf(track: Track): string {
  return `${track.id}|${track.addedAt}`;
}

function schedule<T>(job: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      running++;
      job().then(resolve, reject).finally(() => {
        running--;
        queue.shift()?.();
      });
    };
    if (running < MAX_PARALLEL) start();
    else queue.push(start);
  });
}

async function load(track: Track, key: string): Promise<string | null> {
  const cached = cachedCover(key);
  if (cached) return cached;
  let opened: Awaited<ReturnType<typeof openTrackBytes>> = null;
  try {
    opened = await openTrackBytes(track);
    if (!opened) return null;
    const cover = await extractCoverArt(opened.source);
    return cover ? await saveCover(key, cover) : null;
  } catch {
    return null;
  } finally {
    try { opened?.close(); } catch { /* already closed */ }
  }
}

/** Starts (or joins) loading the cover for a track. */
export function loadCoverArt(track: Track): Promise<string | null> {
  const key = keyOf(track);
  if (known.has(key)) return Promise.resolve(known.get(key) ?? null);
  let p = pending.get(key);
  if (!p) {
    p = schedule(() => load(track, key)).then(uri => {
      known.set(key, uri);
      pending.delete(key);
      return uri;
    });
    pending.set(key, p);
  }
  return p;
}

/** The cover image URI for a track, or null (none, or not loaded yet). */
export function useCoverArt(track: Track | null | undefined): string | null {
  const key = track ? keyOf(track) : null;
  const [loaded, setLoaded] = useState<{ key: string; uri: string } | null>(null);
  useEffect(() => {
    if (!track || !key || known.has(key)) return;
    let live = true;
    loadCoverArt(track).then(uri => {
      // Only re-render when there is a picture to show.
      if (live && uri) setLoaded({ key, uri });
    });
    return () => { live = false; };
  }, [track, key]);
  if (!key) return null;
  if (known.has(key)) return known.get(key) ?? null;
  return loaded?.key === key ? loaded.uri : null;
}
