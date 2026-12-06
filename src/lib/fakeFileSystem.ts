/**
 * In-memory FileSystemPort for tests (test-only, like testUtils.ts).
 *
 * Lets tests build folder trees with real-world hazards that are awkward or
 * unsafe to create on a CI disk: symbolic links that point outside the
 * approved folder, link loops, two paths that reach the same folder (bind
 * mounts), files whose real path escapes, and entries that fail to read.
 */
import type { FileKind, FileStat, FileSystemPort } from './audioFileManager';

export type FakeNode =
  | { kind: 'file'; bytes: Uint8Array; sizeBytes?: number }
  | { kind: 'directory'; id?: string }
  | { kind: 'symlink'; target: string }
  | { kind: 'other' };

type Operation = 'lstat' | 'readdir' | 'realpath' | 'readHeader';

/** Error shaped like Node's fs errors (`code` = 'ENOENT', 'EACCES', ...). */
export function fsError(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash <= 0 ? '/' : path.slice(0, slash);
}

/** Minimal ID3-tagged MP3 header. */
export const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
/** Minimal RIFF/WAVE header. */
export const WAV_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45,
]);
/** Plain text pretending to be audio. */
export const TEXT_BYTES = new TextEncoder().encode('hello world!');

export class FakeFileSystem implements FileSystemPort {
  private readonly nodes = new Map<string, FakeNode>();
  private readonly failures = new Map<string, Error>();
  private readonly realpathOverrides = new Map<string, string>();
  /** Every path lstat was called with, so tests can prove links were not followed. */
  readonly lstatCalls: string[] = [];

  constructor(tree: Record<string, FakeNode> = {}) {
    this.add('/', { kind: 'directory' });
    for (const [path, node] of Object.entries(tree)) this.add(path, node);
  }

  /** Adds a node, creating missing parent folders. */
  add(path: string, node: FakeNode): this {
    for (let p = parentOf(path); !this.nodes.has(p); p = parentOf(p)) {
      this.nodes.set(p, { kind: 'directory' });
    }
    this.nodes.set(path, node);
    return this;
  }

  /** Makes `operation` on `path` throw `error`. */
  failOn(operation: Operation, path: string, error: Error): this {
    this.failures.set(`${operation}:${path}`, error);
    return this;
  }

  /** Makes realpath(path) return `realPath` (simulates a hard link or a swapped parent). */
  setRealpath(path: string, realPath: string): this {
    this.realpathOverrides.set(path, realPath);
    return this;
  }

  async lstat(path: string): Promise<FileStat> {
    this.lstatCalls.push(path);
    const node = this.get('lstat', path);
    const kind: FileKind = node.kind;
    const sizeBytes = node.kind === 'file' ? node.sizeBytes ?? node.bytes.length : 0;
    const id = node.kind === 'directory' && node.id ? node.id : path;
    return { kind, sizeBytes, id };
  }

  async readdir(path: string): Promise<string[]> {
    const node = this.get('readdir', path);
    if (node.kind !== 'directory') throw fsError('ENOTDIR');
    const prefix = path === '/' ? '/' : `${path}/`;
    return [...this.nodes.keys()]
      .filter((p) => p !== '/' && p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
      .map((p) => p.slice(prefix.length));
  }

  async realpath(path: string): Promise<string> {
    this.throwIfFailing('realpath', path);
    const override = this.realpathOverrides.get(path);
    if (override) return override;
    return this.resolveLinks(path);
  }

  async readHeader(path: string, byteCount: number): Promise<Uint8Array> {
    const node = this.get('readHeader', path);
    if (node.kind !== 'file') throw fsError('EISDIR');
    return node.bytes.slice(0, byteCount);
  }

  /** Follows symlinks component by component, like a real realpath (with an ELOOP guard). */
  private resolveLinks(path: string): string {
    let resolved = '';
    const pending = path.split('/').filter(Boolean);
    for (let hops = 0; pending.length > 0; ) {
      const candidate = `${resolved}/${pending.shift()}`;
      const node = this.nodes.get(candidate);
      if (!node) throw fsError('ENOENT');
      if (node.kind !== 'symlink') {
        resolved = candidate;
        continue;
      }
      if (++hops > 40) throw fsError('ELOOP');
      pending.unshift(...node.target.split('/').filter(Boolean));
      resolved = '';
    }
    return resolved || '/';
  }

  private get(operation: Operation, path: string): FakeNode {
    this.throwIfFailing(operation, path);
    const node = this.nodes.get(path);
    if (!node) throw fsError('ENOENT', `no such file: ${path}`);
    return node;
  }

  private throwIfFailing(operation: Operation, path: string) {
    const failure = this.failures.get(`${operation}:${path}`);
    if (failure) throw failure;
  }
}
