/**
 * Development launcher: runs the whole backend with one command.
 *
 * Architecture role: every service is its own OS process (as it would be in
 * production containers). This script spawns the gateway and the three
 * services as separate Node processes (via tsx), prefixes each output line
 * with the service name, and stops them all on Ctrl+C / SIGTERM. If any
 * service dies, the rest are stopped too, so a half-running system is never
 * left behind.
 *
 * Run: `npm run services` (repo root) or `npm start` (inside services/).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

const SERVICES = [
  { name: 'library', entry: 'library/index.ts', color: 36 },
  { name: 'playlist', entry: 'playlist/index.ts', color: 35 },
  { name: 'recommendation', entry: 'recommendation/index.ts', color: 33 },
  { name: 'gateway', entry: 'gateway/index.ts', color: 32 },
] as const;

const width = Math.max(...SERVICES.map(s => s.name.length));
const children = new Map<string, ChildProcess>();
let stopping = false;

/** Prefixes every line of a child's stream with a coloured `[name]`. */
function pipeLines(stream: NodeJS.ReadableStream, name: string, color: number, out: NodeJS.WriteStream) {
  const label = out.isTTY ? `\x1b[${color}m[${name.padEnd(width)}]\x1b[0m` : `[${name.padEnd(width)}]`;
  createInterface({ input: stream }).on('line', line => out.write(`${label} ${line}\n`));
}

/** Sends SIGTERM to every child, then SIGKILL to stragglers, then exits. */
function stopAll(code: number) {
  if (stopping) return;
  stopping = true;
  console.log('[start-all] stopping all services...');
  for (const child of children.values()) child.kill('SIGTERM');
  const force = setTimeout(() => {
    for (const child of children.values()) child.kill('SIGKILL');
    process.exit(code);
  }, 5000);
  force.unref();
  const waitAll = () => {
    if (children.size === 0) {
      clearTimeout(force);
      process.exit(code);
    }
  };
  waitAll();
  for (const child of children.values()) child.once('exit', waitAll);
}

for (const service of SERVICES) {
  // `node --import tsx` runs TypeScript (incl. the app's extensionless ../src imports).
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(root, service.entry)], {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.set(service.name, child);
  pipeLines(child.stdout!, service.name, service.color, process.stdout);
  pipeLines(child.stderr!, service.name, service.color, process.stderr);
  child.on('exit', (code, signal) => {
    children.delete(service.name);
    if (!stopping) {
      console.error(`[start-all] ${service.name} exited (code ${code}, signal ${signal}); stopping the rest`);
      stopAll(code || 1);
    }
  });
}

console.log('[start-all] gateway: http://localhost:4000/api/v1  (Ctrl+C to stop)');
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('SIGHUP', () => stopAll(0));
