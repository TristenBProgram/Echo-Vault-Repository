/**
 * Audio content signatures ("magic bytes").
 *
 * Why: a file's extension is just part of its name and anyone can rename
 * `evil.exe` to `song.mp3`. The app hands accepted files to native decoders
 * that parse their metadata, so a disguised or malformed file could crash the
 * app. Checking the first few bytes against the format the extension claims
 * rejects disguised files before any decoder sees them.
 *
 * This is a cheap first gate, not a full parser: it confirms the container
 * type, it does not prove the rest of the file is well formed.
 *
 * Pure TypeScript (no Node, Expo or React), so every platform's scanner and
 * the tests can use it.
 */

/** Audio formats the app recognises by content. */
export type AudioFormat = 'mp3' | 'wav' | 'flac' | 'm4a' | 'aac' | 'ogg';

/** How many leading bytes detection needs. Callers read at least this many. */
export const SIGNATURE_BYTES = 12;

/**
 * Which detected formats each extension may contain. `.aac` files are usually
 * raw ADTS streams, but some tools write MP4-wrapped AAC with a `.aac` name,
 * so both are allowed. Everything else must match exactly. A Map (not an
 * object literal) so a name like "x.constructor" can't hit Object.prototype.
 */
const FORMATS_FOR_EXTENSION = new Map<string, readonly AudioFormat[]>([
  ['mp3', ['mp3']],
  ['wav', ['wav']],
  ['flac', ['flac']],
  ['m4a', ['m4a']],
  ['aac', ['aac', 'm4a']],
  ['ogg', ['ogg']],
]);

/** True if `bytes` holds the ASCII text `text` starting at `offset`. */
function hasAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * MPEG audio and ADTS AAC both start with an 11/12-bit frame sync of all ones.
 *
 * Byte 0: 1111 1111            sync
 * Byte 1: 111V VLLP            V = MPEG version (01 is reserved/invalid)
 *                              L = layer: 00 = ADTS AAC, 01/10/11 = MPEG Layer III/II/I
 *                              P = protection bit
 * So the layer bits tell an MP3 frame (layer != 00) from an AAC ADTS frame.
 */
function detectFrameSync(bytes: Uint8Array): AudioFormat | null {
  if (bytes.length < 2 || bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) return null;
  const layer = (bytes[1] >> 1) & 0b11;
  if (layer === 0b00) {
    // ADTS requires the full 12-bit sync (1111 1111 1111) and MPEG-4/2 id bits.
    return (bytes[1] & 0xf0) === 0xf0 ? 'aac' : null;
  }
  const version = (bytes[1] >> 3) & 0b11;
  return version === 0b01 ? null : 'mp3';
}

/**
 * Detects the real audio format from a file's first bytes, or null if the
 * bytes match none of the supported formats.
 *
 * Byte layouts checked (offsets in bytes):
 *   MP3  "ID3" at 0 (ID3v2 tag before the first frame), or an MPEG frame sync at 0
 *   WAV  "RIFF" at 0, 4-byte little-endian size, "WAVE" at 8
 *   FLAC "fLaC" at 0
 *   M4A  4-byte big-endian box size, then "ftyp" at 4 (ISO base media / MP4 container)
 *   AAC  ADTS frame sync at 0 (see detectFrameSync)
 *   OGG  "OggS" at 0 (Ogg page capture pattern)
 */
export function detectAudioFormat(bytes: Uint8Array): AudioFormat | null {
  if (!(bytes instanceof Uint8Array)) return null;
  if (hasAscii(bytes, 0, 'ID3')) return 'mp3';
  if (hasAscii(bytes, 0, 'RIFF') && hasAscii(bytes, 8, 'WAVE')) return 'wav';
  if (hasAscii(bytes, 0, 'fLaC')) return 'flac';
  if (hasAscii(bytes, 4, 'ftyp')) return 'm4a';
  if (hasAscii(bytes, 0, 'OggS')) return 'ogg';
  return detectFrameSync(bytes);
}

/** Lower-case extension after the last dot, or '' when there is none. */
export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  // dot <= 0 also rejects names like ".mp3" that are all extension and no name.
  return dot <= 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/**
 * True only if the file's content matches the format its extension claims.
 * Unknown extensions and unrecognised content both return false, so a caller
 * can treat `false` as "do not process this file".
 */
export function matchesExtension(fileName: string, bytes: Uint8Array): boolean {
  const allowed = FORMATS_FOR_EXTENSION.get(fileExtension(fileName));
  const detected = detectAudioFormat(bytes);
  return allowed !== undefined && detected !== null && allowed.includes(detected);
}
