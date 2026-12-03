/**
 * Structured logger shared by every process.
 *
 * Architecture role: each service writes one JSON object per line to stdout
 * (`{ time, service, level, msg, ...fields }`). `start-all.ts` prefixes the
 * lines with the service name; in production a log shipper can parse them
 * as-is. Set `LOG_LEVEL=silent` (the tests do) to mute output.
 */

export type LogFields = Record<string, unknown>;

export type Logger = {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
};

const LEVELS = { info: 20, warn: 30, error: 40, silent: 100 } as const;
type Level = Exclude<keyof typeof LEVELS, 'silent'>;

function threshold(): number {
  const configured = (process.env.LOG_LEVEL ?? 'info') as keyof typeof LEVELS;
  return LEVELS[configured] ?? LEVELS.info;
}

/** Creates a logger whose lines are tagged with `service`. */
export function createLogger(service: string): Logger {
  const write = (level: Level, msg: string, fields: LogFields = {}) => {
    // The threshold is read per call so tests can silence logs at any time.
    if (LEVELS[level] < threshold()) return;
    const line = JSON.stringify({ time: new Date().toISOString(), service, level, msg, ...fields });
    (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
  };
  return {
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
  };
}

/** Formats an unknown thrown value for a log line. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
