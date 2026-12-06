/**
 * Test helpers: start real services on ephemeral ports with temp data
 * directories, capture published events, and poll for eventual consistency.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import { listen, type Running } from '../shared/http';

// Keep test output readable; the logger reads this on every call.
process.env.LOG_LEVEL = 'silent';

/** Creates a temp directory and returns it with a cleanup function. */
export function tempDir(prefix: string): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(path.join(os.tmpdir(), `echovault-${prefix}-`));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Starts an Express app on an ephemeral port. */
export function serve(app: Express): Promise<Running> {
  return listen(app, 0);
}

/** A fake gateway that records every event published to it. */
export async function eventSink(): Promise<Running & { events: { type: string; payload: unknown }[] }> {
  const events: { type: string; payload: unknown }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      if (req.url === '/internal/events') events.push(JSON.parse(body));
      res.writeHead(202).end();
    });
  });
  const running = await listen(server, 0);
  return { ...running, events };
}

/** Polls `check` until it returns truthy or the timeout elapses. */
export async function waitFor<T>(check: () => T | Promise<T>, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

/** Small JSON fetch wrapper returning status, headers and parsed body. */
export async function api(
  base: string,
  pathName: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; headers: Headers; body: any }> {
  const res = await fetch(`${base}${pathName}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    // Non-JSON bodies (audio) are returned as text.
  }
  return { status: res.status, headers: res.headers, body };
}

/** A valid Track body for the given id. */
export function trackBody(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    uri: `file:///music/${encodeURIComponent(id)}.mp3`,
    fileName: `${id}.mp3`,
    title: `Song ${id}`,
    artist: 'Artist A',
    duration: 180,
    addedAt: 1_700_000_000_000,
    source: 'imported',
    ...overrides,
  };
}

/** URL-encodes an id for a path segment. */
export const enc = encodeURIComponent;
