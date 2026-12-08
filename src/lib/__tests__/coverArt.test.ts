import { bufferSource, extractCoverArt, MAX_COVER_BYTES, sniffImageMime, type ByteSource } from '../coverArt';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 40 }, (_, i) => i), 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 40 }, (_, i) => 200 - i)]);

const bytes = (...parts: (number[] | Uint8Array | string)[]) => {
  const arrays = parts.map(p => (typeof p === 'string' ? new TextEncoder().encode(p) : p instanceof Uint8Array ? p : new Uint8Array(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) { out.set(a, o); o += a.length; }
  return out;
};
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be24 = (n: number) => [(n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const syncsafe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];

function id3v23(frames: Uint8Array[]): Uint8Array {
  const body = bytes(...frames, new Uint8Array(32)); // + padding
  return bytes('ID3', [3, 0, 0], syncsafe(body.length), body, [0xff, 0xfb, 0x90, 0x00]);
}
function apic23(pictureType: number, img: Uint8Array, mime = 'image/jpeg', description = 'cover') {
  const content = bytes([0], mime, [0], [pictureType], description, [0], img);
  return bytes('APIC', be32(content.length), [0, 0], content);
}
function flac(blocks: { type: number; body: Uint8Array }[]) {
  const parts = blocks.map((b, i) => bytes([(i === blocks.length - 1 ? 0x80 : 0) | b.type], be24(b.body.length), b.body));
  return bytes('fLaC', ...parts, [0xff, 0xf8]);
}
function flacPicture(type: number, img: Uint8Array, mime = 'image/png') {
  return bytes(be32(type), be32(mime.length), mime, be32(0), be32(500), be32(500), be32(24), be32(0), be32(img.length), img);
}
const atom = (type: string, ...children: Uint8Array[]) => {
  const body = bytes(...children);
  return bytes(be32(body.length + 8), type, body);
};

/** Counts how many bytes were read, to prove large files aren't loaded whole. */
function counting(buf: Uint8Array): ByteSource & { readBytes: number } {
  const src = { size: buf.length, readBytes: 0, read: async (o: number, l: number) => { const s = buf.subarray(o, Math.min(buf.length, o + l)); src.readBytes += s.length; return s; } };
  return src;
}

describe('extractCoverArt', () => {
  it('reads the front cover from an ID3v2.3 tag', async () => {
    const file = id3v23([apic23(3, JPEG)]);
    const cover = await extractCoverArt(bufferSource(file));
    expect(cover?.mime).toBe('image/jpeg');
    expect(Array.from(cover!.data)).toEqual(Array.from(JPEG));
  });

  it('prefers the front cover over other pictures', async () => {
    const file = id3v23([apic23(4, PNG, 'image/png', 'back'), apic23(3, JPEG)]);
    expect((await extractCoverArt(bufferSource(file)))?.mime).toBe('image/jpeg');
  });

  it('falls back to any picture when there is no front cover', async () => {
    const file = id3v23([apic23(0, PNG, 'image/png')]);
    expect((await extractCoverArt(bufferSource(file)))?.mime).toBe('image/png');
  });

  it('handles UTF-16 descriptions', async () => {
    const content = bytes([1], 'image/jpeg', [0], [3], [0xff, 0xfe, 0x41, 0x00, 0x00, 0x00], JPEG);
    const frame = bytes('APIC', be32(content.length), [0, 0], content);
    expect((await extractCoverArt(bufferSource(id3v23([frame]))))?.data.length).toBe(JPEG.length);
  });

  it('reads ID3v2.4 frames with syncsafe sizes', async () => {
    const content = bytes([3], 'image/png', [0], [3], [0], PNG);
    const frame = bytes('APIC', syncsafe(content.length), [0, 0], content);
    const body = bytes(frame, new Uint8Array(10));
    const file = bytes('ID3', [4, 0, 0], syncsafe(body.length), body);
    expect((await extractCoverArt(bufferSource(file)))?.mime).toBe('image/png');
  });

  it('reads ID3v2.2 PIC frames', async () => {
    const content = bytes([0], 'JPG', [3], 'c', [0], JPEG);
    const frame = bytes('PIC', be24(content.length), content);
    const body = bytes(frame, new Uint8Array(6));
    const file = bytes('ID3', [2, 0, 0], syncsafe(body.length), body);
    expect((await extractCoverArt(bufferSource(file)))?.mime).toBe('image/jpeg');
  });

  it('trusts the image bytes over a wrong declared type', async () => {
    const file = id3v23([apic23(3, PNG, 'image/jpeg')]);
    expect((await extractCoverArt(bufferSource(file)))?.mime).toBe('image/png');
  });

  it('reads a FLAC PICTURE block after other metadata', async () => {
    const file = flac([{ type: 0, body: new Uint8Array(34) }, { type: 4, body: new Uint8Array(20) }, { type: 6, body: flacPicture(3, PNG) }]);
    const cover = await extractCoverArt(bufferSource(file));
    expect(cover?.mime).toBe('image/png');
    expect(cover?.data.length).toBe(PNG.length);
  });

  it('reads MP4 covr art even when moov comes after the audio, without reading the audio', async () => {
    const data = bytes(be32(13), be32(0), JPEG);
    const moov = atom('moov', atom('mvhd', new Uint8Array(20)), atom('udta', atom('meta', new Uint8Array(4), atom('hdlr', new Uint8Array(25)), atom('ilst', atom('covr', atom('data', data))))));
    const mdat = atom('mdat', new Uint8Array(200_000));
    const file = bytes(atom('ftyp', bytes('M4A ', be32(0), 'isom')), mdat, moov);
    const src = counting(file);
    const cover = await extractCoverArt(src);
    expect(cover?.mime).toBe('image/jpeg');
    expect(src.readBytes).toBeLessThan(1000);
  });

  it('returns null for files without art', async () => {
    expect(await extractCoverArt(bufferSource(id3v23([])))).toBeNull();
    expect(await extractCoverArt(bufferSource(flac([{ type: 0, body: new Uint8Array(34) }])))).toBeNull();
    expect(await extractCoverArt(bufferSource(bytes(atom('ftyp', bytes('M4A ')), atom('mdat', new Uint8Array(10)))))).toBeNull();
    expect(await extractCoverArt(bufferSource(bytes('RIFF', be32(4), 'WAVE')))).toBeNull();
    expect(await extractCoverArt(bufferSource(new Uint8Array(0)))).toBeNull();
  });

  it('never throws on truncated or corrupt input', async () => {
    const good = id3v23([apic23(3, JPEG)]);
    for (let cut = 0; cut < good.length; cut += 7) {
      await expect(extractCoverArt(bufferSource(good.subarray(0, cut)))).resolves.toBeDefined();
    }
    const corrupt = bytes('ID3', [3, 0, 0], syncsafe(500), 'APIC', be32(0xffffff), [0, 0]);
    expect(await extractCoverArt(bufferSource(corrupt))).toBeNull();
    const throwing: ByteSource = { size: 100, read: async () => { throw new Error('io'); } };
    expect(await extractCoverArt(throwing)).toBeNull();
  });

  it('ignores pictures that are not images or are too large', async () => {
    expect(await extractCoverArt(bufferSource(id3v23([apic23(3, bytes('not an image at all, just text'), 'text/plain')])))).toBeNull();
    const big: ByteSource = { size: MAX_COVER_BYTES * 4, read: async (o, l) => (o === 0 ? bytes('ID3', [3, 0, 0], syncsafe(MAX_COVER_BYTES * 3)) : new Uint8Array(Math.min(l, 16))) };
    expect(await extractCoverArt(big)).toBeNull();
  });
});

describe('sniffImageMime', () => {
  it('detects common formats and normalizes declared jpg', () => {
    expect(sniffImageMime(JPEG)).toBe('image/jpeg');
    expect(sniffImageMime(PNG)).toBe('image/png');
    expect(sniffImageMime(bytes('RIFF', be32(0), 'WEBP'))).toBe('image/webp');
    expect(sniffImageMime(new Uint8Array(4), 'image/jpg')).toBe('image/jpeg');
    expect(sniffImageMime(new Uint8Array(4), 'application/x-evil')).toBeNull();
  });
});
