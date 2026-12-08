/**
 * Phone side of album art: reads a song file in small pieces and keeps each
 * extracted cover as an image file in the app's cache folder, so it is found
 * once and then loads instantly.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import type { Track } from '../types';
import type { ByteSource, CoverImage } from './coverArt';

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function coversDir(): Directory {
  return new Directory(Paths.cache, 'covers');
}

function cacheName(key: string): string {
  // Track ids are URIs; keep only safe characters for a file name.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return `${h.toString(16)}-${key.length}`;
}

/** A cover saved earlier for this key, if any. */
export function cachedCover(key: string): string | null {
  try {
    for (const ext of Object.values(EXT)) {
      const file = new File(coversDir(), `${cacheName(key)}.${ext}`);
      if (file.exists) return file.uri;
    }
  } catch {
    // No cache yet.
  }
  return null;
}

/** Opens a song for random-access reading. Call `close` when done. */
export async function openTrackBytes(track: Track): Promise<{ source: ByteSource; close: () => void } | null> {
  const file = new File(track.uri);
  if (!file.exists) return null;
  const handle = file.open(FileMode.ReadOnly);
  const size = handle.size ?? file.size ?? 0;
  return {
    source: {
      size,
      read: async (offset, length) => {
        handle.offset = offset;
        return handle.readBytes(Math.max(0, Math.min(length, size - offset)));
      },
    },
    close: () => handle.close(),
  };
}

/** Saves an extracted cover and returns a URI an <Image> can show. */
export async function saveCover(key: string, cover: CoverImage): Promise<string | null> {
  const dir = coversDir();
  dir.create({ idempotent: true, intermediates: true });
  const file = new File(dir, `${cacheName(key)}.${EXT[cover.mime] ?? 'img'}`);
  if (file.exists) file.delete();
  file.create();
  await file.write(cover.data);
  return file.uri;
}
