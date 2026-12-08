/**
 * Browser side of album art: reads a song saved in this browser in small
 * pieces, and shows a found cover through a blob: URL for this session.
 * (Reading the cover again on the next visit is cheap: only a few kilobytes.)
 */
import type { Track } from '../types';
import type { ByteSource, CoverImage } from './coverArt';
import { getAudio } from './webAudioStore';

export function cachedCover(): string | null {
  return null;
}

export async function openTrackBytes(track: Track): Promise<{ source: ByteSource; close: () => void } | null> {
  const blob = (await getAudio(track.id)) ?? (track.uri.startsWith('blob:') ? await (await fetch(track.uri)).blob() : null);
  if (!blob) return null;
  return {
    source: {
      size: blob.size,
      read: async (offset, length) => new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
    },
    close: () => {},
  };
}

export async function saveCover(_key: string, cover: CoverImage): Promise<string | null> {
  const data = new Uint8Array(cover.data); // copy into a plain ArrayBuffer for Blob
  return URL.createObjectURL(new Blob([data], { type: cover.mime }));
}
