/**
 * Library service - data store layer.
 *
 * Architecture role: the library service owns tracks, uploaded audio and the
 * recently-played list, plus the server-side locations of tracks found by
 * scanning the approved music folders; nobody else reads these files. Metadata lives in one
 * JSON document (`library.json`, written atomically by `JsonFile`). Audio
 * bytes live in `audio/<sha256(id)>`: file names come from a hash of the id,
 * never from the raw id, so a client-chosen id cannot escape the directory.
 *
 * State is held in memory (Maps keyed by id, which unlike plain objects are
 * safe for ids such as "__proto__") and saved after every change.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { Track } from '../shared/domain';
import { JsonFile } from '../shared/jsonStore';
import { idToFileName } from '../shared/validation';

/** What the store knows about a track's uploaded audio file. */
export type AudioRecord = { trackId: string; contentType: string; size: number; file: string };

/**
 * Where a SCANNED track's audio lives on the server's disk. Server-side only:
 * `path` (absolute, canonical) and `fileId` (dev:ino at scan time) are never
 * sent to clients. Streaming re-checks both before reading (see
 * nodeFileSystem.openScannedFile).
 */
export type ScannedRecord = { trackId: string; path: string; fileId: string; contentType: string };

/** One skipped or failed entry of a scan, with its path relative to its music folder. */
export type ScanEntry = { path: string; reason: string };

/** The report `POST /scans` returns and `GET /scans/latest` replays. Contains no absolute paths. */
export type ScanReportBody = {
  found: number;
  added: number;
  skipped: ScanEntry[];
  errors: { path: string; code: string }[];
  foldersVisited: number;
  durationMs: number;
  finishedAt: number;
  /** Present only when `skipped` was truncated: how many entries were skipped in total. */
  skippedTotal?: number;
};

/**
 * Shape of `library.json`. `scanned` and `lastScan` were added for Scan
 * Device; older documents without them load as "nothing scanned yet".
 */
type LibraryDocument = {
  version: 1;
  tracks: Track[];
  recents: string[];
  audio: AudioRecord[];
  scanned?: ScannedRecord[];
  lastScan?: ScanReportBody | null;
};

/** Persistent state of the library service. */
export class LibraryStore {
  private readonly doc: JsonFile<LibraryDocument>;
  private readonly tracks = new Map<string, Track>();
  private readonly audio = new Map<string, AudioRecord>();
  private readonly scanned = new Map<string, ScannedRecord>();
  /** The most recent scan report, or null before the first scan. */
  lastScan: ScanReportBody | null = null;
  private recentIds: string[] = [];
  /** Directory that holds the audio files (and in-progress uploads). */
  readonly audioDir: string;

  /** Loads (or initialises) the store inside `dataDir`. */
  constructor(dataDir: string) {
    this.audioDir = path.join(dataDir, 'audio');
    mkdirSync(this.audioDir, { recursive: true });
    this.doc = new JsonFile<LibraryDocument>(path.join(dataDir, 'library.json'));
    const loaded = this.doc.load(() => ({ version: 1, tracks: [], recents: [], audio: [] }));
    for (const track of loaded.tracks ?? []) this.tracks.set(track.id, track);
    for (const record of loaded.audio ?? []) this.audio.set(record.trackId, record);
    for (const record of loaded.scanned ?? []) this.scanned.set(record.trackId, record);
    this.lastScan = loaded.lastScan ?? null;
    this.recentIds = loaded.recents ?? [];
  }

  /** All tracks, in no particular order. */
  listTracks(): Track[] {
    return [...this.tracks.values()];
  }

  getTrack(id: string): Track | undefined {
    return this.tracks.get(id);
  }

  setTrack(track: Track): void {
    this.tracks.set(track.id, track);
  }

  deleteTrack(id: string): boolean {
    return this.tracks.delete(id);
  }

  /** Recently played ids, newest first. */
  get recents(): string[] {
    return this.recentIds;
  }

  set recents(ids: string[]) {
    this.recentIds = ids;
  }

  getAudio(trackId: string): AudioRecord | undefined {
    return this.audio.get(trackId);
  }

  setAudio(record: AudioRecord): void {
    this.audio.set(record.trackId, record);
  }

  /** Forgets the audio record and removes its file from disk. */
  async deleteAudio(trackId: string): Promise<void> {
    const record = this.audio.get(trackId);
    this.audio.delete(trackId);
    if (record) await rm(this.audioPath(record.file), { force: true });
  }

  getScanned(trackId: string): ScannedRecord | undefined {
    return this.scanned.get(trackId);
  }

  setScanned(record: ScannedRecord): void {
    this.scanned.set(record.trackId, record);
  }

  /**
   * Forgets where a scanned track lives. Deliberately touches NOTHING on disk:
   * the file belongs to the user's music folder, not to the service.
   */
  forgetScanned(trackId: string): void {
    this.scanned.delete(trackId);
  }

  /** Safe on-disk name for a track's audio (hash of the id). */
  audioFileName(trackId: string): string {
    return idToFileName(trackId);
  }

  /** Absolute path of an audio file name produced by `audioFileName`. */
  audioPath(fileName: string): string {
    return path.join(this.audioDir, fileName);
  }

  /** A fresh, unique temp path for an upload in progress. */
  tempAudioPath(): string {
    return path.join(this.audioDir, `.upload-${randomUUID()}.tmp`);
  }

  /** Persists the metadata document atomically. */
  save(): Promise<void> {
    return this.doc.save({
      version: 1,
      tracks: this.listTracks(),
      recents: this.recentIds,
      audio: [...this.audio.values()],
      scanned: [...this.scanned.values()],
      lastScan: this.lastScan,
    });
  }
}
