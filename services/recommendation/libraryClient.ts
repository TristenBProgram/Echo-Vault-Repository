/**
 * Recommendation service - REST client for the library service.
 *
 * Architecture role: services never read each other's data files. To score
 * recommendations this service asks the library service, over its public
 * REST API, for the tracks and the recently-played ids. If the library is
 * unreachable the request fails with 502 instead of recommending from stale
 * or empty data.
 */
import type { Track } from '../shared/domain';
import { badGateway } from '../shared/errors';
import { API_BASE } from '../shared/http';
import { describeError } from '../shared/logger';

const TIMEOUT_MS = 5000;

/** Snapshot of the library needed for scoring. */
export type LibrarySnapshot = { tracks: Track[]; recents: string[] };

/** Fetches one JSON array from the library service or throws a 502. */
async function fetchArray<T>(baseUrl: string, path: string): Promise<T[]> {
  let res: Response;
  try {
    res = await fetch(new URL(`${API_BASE}${path}`, baseUrl), { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw badGateway(`Library service unreachable: ${describeError(error)}`);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw badGateway(`Library service answered ${res.status} for ${path}`);
  }
  const body: unknown = await res.json().catch(() => undefined);
  if (!Array.isArray(body)) throw badGateway(`Library service returned an invalid ${path} response`);
  return body as T[];
}

/** Fetches tracks and recents in parallel. */
export async function fetchLibrary(baseUrl: string): Promise<LibrarySnapshot> {
  const [tracks, recents] = await Promise.all([
    fetchArray<Track>(baseUrl, '/tracks'),
    fetchArray<string>(baseUrl, '/recents'),
  ]);
  return { tracks, recents: recents.filter((id): id is string => typeof id === 'string') };
}
