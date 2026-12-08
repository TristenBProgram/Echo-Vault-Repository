/**
 * Finds the album art embedded in an audio file.
 *
 * Supported: ID3v2.2/2.3/2.4 tags (MP3, and AAC/WAV files that carry one at
 * the start), FLAC PICTURE blocks, and the MP4 `covr` atom (M4A/AAC). Only
 * headers and the picture itself are read, through a random-access
 * `ByteSource`, so a long song is never loaded into memory just to find its
 * cover. Anything malformed or unsupported returns null; it never throws for
 * bad input.
 */

export type ByteSource = {
  /** Total length in bytes. */
  size: number;
  /** Up to `length` bytes starting at `offset` (fewer at the end of the file). */
  read(offset: number, length: number): Promise<Uint8Array>;
};

export type CoverImage = { mime: string; data: Uint8Array };

/** Pictures bigger than this are ignored (a cover should be well under it). */
export const MAX_COVER_BYTES = 8 * 1024 * 1024;

/** Wraps an in-memory buffer (used by tests and small files). */
export function bufferSource(bytes: Uint8Array): ByteSource {
  return { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, Math.min(bytes.length, offset + length)) };
}

export async function extractCoverArt(source: ByteSource): Promise<CoverImage | null> {
  try {
    const head = await source.read(0, 12);
    if (head.length < 4) return null;
    if (ascii(head, 0, 3) === 'ID3') return await fromId3(source);
    if (ascii(head, 0, 4) === 'fLaC') return await fromFlac(source);
    if (head.length >= 8 && ascii(head, 4, 4) === 'ftyp') return await fromMp4(source);
    return null;
  } catch {
    return null;
  }
}

// ---------- helpers ----------

function ascii(b: Uint8Array, start: number, length: number): string {
  let s = '';
  for (let i = start; i < start + length && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u24 = (b: Uint8Array, i: number) => (b[i] << 16) + (b[i + 1] << 8) + b[i + 2];
const syncsafe = (b: Uint8Array, i: number) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);

/** Guesses the image type from its first bytes (tags sometimes mislabel it). */
export function sniffImageMime(data: Uint8Array, declared = ''): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 8 && data[0] === 0x89 && ascii(data, 1, 3) === 'PNG') return 'image/png';
  if (data.length >= 12 && ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 4) === 'WEBP') return 'image/webp';
  if (data.length >= 6 && ascii(data, 0, 3) === 'GIF') return 'image/gif';
  return /^image\/(jpeg|jpg|png|webp|gif)$/i.test(declared) ? declared.toLowerCase().replace('jpg', 'jpeg') : null;
}

function image(data: Uint8Array, declared?: string): CoverImage | null {
  if (data.length < 16 || data.length > MAX_COVER_BYTES) return null;
  const mime = sniffImageMime(data, declared);
  return mime ? { mime, data } : null;
}

/** Removes ID3 "unsynchronisation" (0xFF 0x00 → 0xFF). */
function unsync(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, n);
}

/** Index just past a text terminator for the given ID3 text encoding. */
function skipText(b: Uint8Array, start: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    for (let i = start; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2;
  } else {
    for (let i = start; i < b.length; i++) if (b[i] === 0) return i + 1;
  }
  return b.length;
}

// ---------- ID3v2 ----------

async function fromId3(source: ByteSource): Promise<CoverImage | null> {
  const header = await source.read(0, 10);
  if (header.length < 10) return null;
  const version = header[3];
  const flags = header[5];
  const tagSize = syncsafe(header, 6);
  if (version < 2 || version > 4 || tagSize <= 0 || tagSize > MAX_COVER_BYTES * 2) return null;
  let tag = await source.read(10, tagSize);
  if (flags & 0x80 && version < 4) tag = unsync(tag);

  let pos = 0;
  if (version >= 3 && flags & 0x40) {
    // Skip the extended header.
    const ext = version === 4 ? syncsafe(tag, 0) : u32(tag, 0) + 4;
    pos = ext;
  }
  const idLen = version === 2 ? 3 : 4;
  const headLen = version === 2 ? 6 : 10;
  let fallback: CoverImage | null = null;

  while (pos + headLen <= tag.length) {
    const id = ascii(tag, pos, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding
    const size = version === 2 ? u24(tag, pos + 3) : version === 4 ? syncsafe(tag, pos + 4) : u32(tag, pos + 4);
    const frameFlags = version === 2 ? 0 : tag[pos + 9];
    const start = pos + headLen;
    if (size <= 0 || start + size > tag.length) break;
    if (id === 'APIC' || id === 'PIC') {
      let frame = tag.subarray(start, start + size);
      if (version === 4 && frameFlags & 0x02) frame = unsync(frame);
      if (version === 4 && frameFlags & 0x01) frame = frame.subarray(4); // data length indicator
      const pic = readPictureFrame(frame, id === 'PIC');
      if (pic) {
        if (pic.type === 3) return pic.image; // front cover wins
        fallback ??= pic.image;
      }
    }
    pos = start + size;
  }
  return fallback;
}

function readPictureFrame(frame: Uint8Array, v22: boolean): { type: number; image: CoverImage } | null {
  if (frame.length < 4) return null;
  const encoding = frame[0];
  let i = 1;
  let declared = '';
  if (v22) {
    const fmt = ascii(frame, 1, 3).toUpperCase();
    declared = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
    i = 4;
  } else {
    const end = skipText(frame, 1, 0);
    declared = ascii(frame, 1, end - 2);
    i = end;
  }
  const type = frame[i];
  i = skipText(frame, i + 1, encoding); // description
  const img = image(frame.subarray(i), declared);
  return img ? { type, image: img } : null;
}

// ---------- FLAC ----------

async function fromFlac(source: ByteSource): Promise<CoverImage | null> {
  let pos = 4;
  let fallback: CoverImage | null = null;
  for (let blocks = 0; blocks < 128 && pos + 4 <= source.size; blocks++) {
    const h = await source.read(pos, 4);
    if (h.length < 4) break;
    const last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const length = u24(h, 1);
    if (type === 6 && length <= MAX_COVER_BYTES + 4096) {
      const block = await source.read(pos + 4, length);
      const pic = readFlacPicture(block);
      if (pic) {
        if (pic.type === 3) return pic.image;
        fallback ??= pic.image;
      }
    }
    pos += 4 + length;
    if (last) break;
  }
  return fallback;
}

function readFlacPicture(b: Uint8Array): { type: number; image: CoverImage } | null {
  if (b.length < 32) return null;
  let i = 0;
  const type = u32(b, i); i += 4;
  const mimeLen = u32(b, i); i += 4;
  const declared = ascii(b, i, mimeLen); i += mimeLen;
  const descLen = u32(b, i); i += 4 + descLen;
  i += 16; // width, height, depth, colours
  const dataLen = u32(b, i); i += 4;
  if (i + dataLen > b.length) return null;
  const img = image(b.subarray(i, i + dataLen), declared);
  return img ? { type, image: img } : null;
}

// ---------- MP4 / M4A ----------

const CONTAINERS: Record<string, number> = { moov: 0, udta: 0, ilst: 0, covr: 0, meta: 4 };

async function fromMp4(source: ByteSource): Promise<CoverImage | null> {
  // Walk moov → udta → meta → ilst → covr → data, reading only atom headers.
  const path = ['moov', 'udta', 'meta', 'ilst', 'covr', 'data'];
  let start = 0;
  let end = source.size;
  for (const want of path) {
    const found = await findAtom(source, start, end, want);
    if (!found) return null;
    if (want === 'data') {
      // data atom: 4 bytes type indicator, 4 bytes locale, then the image.
      const length = found.end - found.body - 8;
      if (length <= 0 || length > MAX_COVER_BYTES) return null;
      const typeBytes = await source.read(found.body, 4);
      const kind = typeBytes.length === 4 ? u32(typeBytes, 0) & 0xffffff : 0;
      const declared = kind === 14 ? 'image/png' : kind === 13 ? 'image/jpeg' : '';
      return image(await source.read(found.body + 8, length), declared);
    }
    start = found.body + (CONTAINERS[want] ?? 0);
    end = found.end;
  }
  return null;
}

async function findAtom(source: ByteSource, start: number, end: number, type: string): Promise<{ body: number; end: number } | null> {
  let pos = start;
  for (let n = 0; n < 4096 && pos + 8 <= end; n++) {
    const h = await source.read(pos, 16);
    if (h.length < 8) return null;
    let size = u32(h, 0);
    let headerLen = 8;
    if (size === 1) {
      if (h.length < 16) return null;
      size = u32(h, 8) * 2 ** 32 + u32(h, 12);
      headerLen = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerLen || pos + size > end) return null;
    if (ascii(h, 4, 4) === type) return { body: pos + headerLen, end: pos + size };
    pos += size;
  }
  return null;
}
