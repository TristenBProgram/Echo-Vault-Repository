/**
 * API gateway - routing table and configuration.
 *
 * Architecture role: the gateway is the only public entry point. This module
 * says which service owns which public path and who subscribes to which event.
 * Service URLs are read at request time from the config object, so tests can
 * start the gateway first and fill in ephemeral service ports afterwards.
 */

export type ServiceName = 'library' | 'playlist' | 'recommendation';

export type GatewayConfig = {
  /** Base URL of each downstream service. */
  services: Record<ServiceName, string>;
  /** Value of Access-Control-Allow-Origin ('*' in development). */
  corsOrigin: string;
};

/** Public path prefixes (under /api/v1) and the service that owns each. */
export const ROUTES: readonly { prefix: string; exact?: boolean; service: ServiceName }[] = [
  { prefix: '/api/v1/tracks', service: 'library' },
  { prefix: '/api/v1/recents', exact: true, service: 'library' },
  { prefix: '/api/v1/scans', service: 'library' },
  { prefix: '/api/v1/playlists', service: 'playlist' },
  { prefix: '/api/v1/recommendations', service: 'recommendation' },
];

/**
 * Event subscriptions: which services receive which event types.
 * Types without subscribers (`track.played`, `playlist.changed`,
 * `scan.completed`) are only
 * logged by the bus today; adding a subscriber is a one-line change here.
 */
export const SUBSCRIPTIONS: Readonly<Record<string, readonly ServiceName[]>> = {
  'track.deleted': ['playlist', 'recommendation'],
  'track.played': [],
  'playlist.changed': [],
  'scan.completed': [],
};

/** Finds the owning service for a request path (matched on segment boundaries). */
export function routeFor(pathname: string): ServiceName | undefined {
  for (const route of ROUTES) {
    if (pathname === route.prefix) return route.service;
    if (!route.exact && pathname.startsWith(`${route.prefix}/`)) return route.service;
  }
  return undefined;
}

/** Reads the gateway configuration from the environment. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  return {
    services: {
      library: env.LIBRARY_URL ?? 'http://localhost:4001',
      playlist: env.PLAYLIST_URL ?? 'http://localhost:4002',
      recommendation: env.RECOMMENDATION_URL ?? 'http://localhost:4003',
    },
    corsOrigin: env.CORS_ORIGIN ?? '*',
  };
}
