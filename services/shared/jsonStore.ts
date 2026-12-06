/**
 * Durable JSON document persistence used by each service's store layer.
 *
 * Architecture role: "each service owns its data". Every service keeps its
 * whole state as one JSON document in its own data directory
 * (`services/data/<service>/`, or `DATA_DIR`). The store layer keeps the
 * state in memory and calls `JsonFile.save` after each change.
 *
 * Writes are atomic: the document is written to a unique temp file in the
 * same directory, flushed to disk, then `rename`d over the real file. A rename
 * within one directory is atomic on POSIX, so a crash leaves either the old or
 * the new document, never a half-written one. Saves are queued so they reach
 * the disk in call order (the last save always wins).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * Writes `data` to `file` atomically (temp file + fsync + rename).
 * The temp name is random so concurrent writers never share a temp file.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  // 'wx' fails instead of following a pre-existing file or symlink at the temp path.
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(temp, { force: true });
    throw error;
  }
  await handle.close();
  try {
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** One JSON document on disk, loaded once at startup and saved atomically. */
export class JsonFile<T> {
  private queue: Promise<void> = Promise.resolve();

  /** @param file absolute path; its directory is created if missing. */
  constructor(readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
  }

  /**
   * Reads the document synchronously (startup only). Returns `fallback()` when
   * the file does not exist yet. A corrupt file throws instead of silently
   * starting empty, so a bad disk never wipes a user's library.
   */
  load(fallback: () => T): T {
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback();
      throw error;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Corrupt data file ${this.file}: not valid JSON. Fix or move it aside and restart.`);
    }
  }

  /**
   * Queues an atomic write of `value` (serialized now, so later in-memory
   * changes don't leak into this write) and resolves once it is on disk.
   */
  save(value: T): Promise<void> {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const write = this.queue.then(() => writeFileAtomic(this.file, text));
    // Keep the chain alive even if this write fails; the caller still sees the error.
    this.queue = write.catch(() => undefined);
    return write;
  }
}
