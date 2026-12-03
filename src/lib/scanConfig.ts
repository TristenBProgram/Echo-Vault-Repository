/**
 * Scan Device configuration: the ONE place that says which files the scanner
 * may accept and how far it may go.
 *
 * Keeping every limit here (instead of scattered literals) means a security
 * review only has to read one file, and tests can override any limit by
 * passing their own `ScanLimits` to AudioFileManager.
 *
 * Approved folders are NOT hard-coded here because they differ per platform
 * (see docs/scan-device/THREAT_MODEL.md); each platform passes its approved
 * roots to the AudioFileManager constructor.
 */

/**
 * Audio extensions the app can play. Same list as AUDIO_EXTENSIONS in
 * src/lib/quickTransfer.ts. A Set gives an O(1) lookup instead of an
 * if/else chain, and adding a format is a one-word change.
 */
export const ALLOWED_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  'mp3',
  'wav',
  'flac',
  'm4a',
  'aac',
  'ogg',
]);

/** Limits that keep one scan bounded in time, memory and trust. */
export type ScanLimits = {
  /** Largest file accepted, in bytes. Stops huge files from exhausting memory when read. */
  readonly maxFileSizeBytes: number;
  /** Longest file name accepted (255 is the common file-system limit for one name). */
  readonly maxFileNameLength: number;
  /** How many folders deep below the start folder the scan may go (start folder = depth 0). */
  readonly maxDepth: number;
  /** Most audio files one scan may return; matches the Android media query limit in scanner.ts. */
  readonly maxFilesPerScan: number;
};

/** Default limits used by the app. Tests pass smaller ones to hit the boundaries quickly. */
export const DEFAULT_SCAN_LIMITS: ScanLimits = Object.freeze({
  maxFileSizeBytes: 500 * 1024 * 1024, // 500 MB: well above a long lossless album track
  maxFileNameLength: 255,
  maxDepth: 12,
  maxFilesPerScan: 10_000,
});
