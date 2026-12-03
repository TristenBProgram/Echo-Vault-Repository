# EchoVault services

Backend for the **web version** of EchoVault. The phone app stays offline-first;
the Expo web build stores its library on this server instead.

Three domain microservices sit behind one API gateway. Each service is its own
process, owns its own data directory, and talks to the others only over REST.
Cross-service "news" (a track was deleted, played, a playlist changed) travels
as events through the gateway's event bus. Inside each service the code is
layered: **routes -> service logic -> store**.

The services reuse the app's pure domain logic from `../src` (types, `addRecent`,
playlist helpers, `recommendTracks`, ...) through `shared/domain.ts`, so the web
backend and the phone app follow identical rules.

## Architecture

```
                 Expo web app (browser, any origin)
                               |
                               v   REST + CORS
          +----------------------------------------------+
          |              API gateway  :4000              |
          |  /api/v1/health   (aggregated health)        |
          |  reverse proxy    (streams bodies + Range)   |
          |  /internal/events (event bus, fan-out)       |
          +----------------------------------------------+
             |  /tracks* /recents  |  /playlists*  |  /recommendations*
             v                     v               v
     +----------------+   +----------------+   +-----------------------+
     | library  :4001 |   | playlist :4002 |   | recommendation :4003  |
     | tracks, audio, |   | playlists      |   | like/hide preferences |
     | recents        |   |                |   |                       |
     +----------------+   +----------------+   +-----------------------+
     | data/library/  |   | data/playlist/ |   | data/recommendation/  |
     +----------------+   +----------------+   +-----------------------+
             ^                                          |
             +------ GET /tracks, GET /recents ---------+   (REST, LIBRARY_URL)

  Events:  library --track.deleted--> bus --> playlist        (remove from playlists)
                                          \-> recommendation  (drop from likes/hides)
           library --track.played-->  bus (logged)
           playlist --playlist.changed--> bus (logged)
```

| Process | Port | Owns | Data |
|---|---|---|---|
| `gateway` | 4000 | Public entry point: proxy, CORS, health, event bus | none |
| `library` | 4001 | Tracks, uploaded audio, recently played | `data/library/library.json`, `data/library/audio/<sha256(id)>` |
| `playlist` | 4002 | Playlists | `data/playlist/playlists.json` |
| `recommendation` | 4003 | Like/hide preferences (reads tracks + recents from library over REST) | `data/recommendation/preferences.json` |

## Running

```bash
npm install --prefix services   # once (services have their own package.json + lockfile)
npm run services                # from the repo root: starts all four processes
```

`start-all.ts` spawns the four processes, prefixes their log lines
(`[library] {...}`), and stops all of them on Ctrl+C (or when any one crashes).
Point the web app at `http://localhost:4000/api/v1`.

Inside `services/`: `npm start`, `npm test`, `npm run typecheck`, or one service
alone with `npm run start:library` (also `start:playlist`, `start:recommendation`,
`start:gateway`).

### Environment

| Variable | Used by | Default |
|---|---|---|
| `PORT` | all | 4000 / 4001 / 4002 / 4003 |
| `HOST` | all | `127.0.0.1` (loopback only) |
| `DATA_DIR` | library, playlist, recommendation | `services/data/<service>` |
| `GATEWAY_URL` | services (event publishing) | `http://localhost:4000` |
| `LIBRARY_URL` | gateway, recommendation | `http://localhost:4001` |
| `PLAYLIST_URL` / `RECOMMENDATION_URL` | gateway | `http://localhost:4002` / `:4003` |
| `CORS_ORIGIN` | gateway | `*` |
| `LOG_LEVEL` | all | `info` (`warn`, `error`, `silent`) |

## REST API

Base path `/api/v1` on the gateway and on every service. Ids are client-chosen
strings (the app uses `file://` / `content://` URIs), **URL-encoded** in paths
(`encodeURIComponent`). Ids must be 1-200 characters without control
characters. Errors are always JSON: `{ "error": { "code": "...", "message": "..." } }`.

Track = `{ id, uri, fileName?, title, artist, duration, addedAt, source: 'device'|'imported' }`.
Once audio is uploaded, the server sets `uri` to `/api/v1/tracks/<encodedId>/audio`
(also the default when a track is created without a `uri`).

Playlist = `{ id, name, category, trackIds, createdAt, updatedAt }` with
`category` one of Workout, Study, Driving, Chill, Party, Sleep, Hip-Hop, R&B,
Pop, Country, Rock, Favorites, Custom.

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| GET | `/health` (gateway) | | 200 `{ status: 'ok'\|'degraded', services: { library, playlist, recommendation: 'up'\|'down' } }` | |
| GET | `/health` (each service) | | 200 `{ status: 'ok', service }` | |
| **Library** | | | | |
| GET | `/tracks` | | 200 `Track[]`, newest `addedAt` first | |
| PUT | `/tracks/:id` | Track (`id` = path id; `uri` optional) | 201 created (+`Location`) / 200 replaced, `Track` | 400 |
| GET | `/tracks/:id` | | 200 `Track` | 400, 404 |
| PATCH | `/tracks/:id` | `{ title?, artist?, duration? }` (at least one) | 200 `Track` | 400, 404 |
| DELETE | `/tracks/:id` | | 204 (also deletes audio + recents entry; publishes `track.deleted`) | 404 |
| PUT | `/tracks/:id/audio` | raw bytes, `Content-Type: audio/*` or `application/octet-stream`, max 200 MB | 204 | 400 empty, 404, 413, 415 |
| GET | `/tracks/:id/audio` | optional `Range: bytes=a-b` / `a-` / `-n` | 200 full or 206 + `Content-Range`; always `Accept-Ranges: bytes` | 404, 416 (+`Content-Range: bytes */size`) |
| POST | `/tracks/:id/plays` | | 204 (recents via the app's `addRecent`; publishes `track.played`) | 404 |
| GET | `/recents` | | 200 `string[]` track ids, newest first (max 20) | |
| **Playlist** | | | | |
| GET | `/playlists` | | 200 `Playlist[]` (oldest `createdAt` first) | |
| PUT | `/playlists/:id` | full Playlist | 201 / 200 `Playlist` (name trimmed, duplicate ids removed) | 400 |
| GET | `/playlists/:id` | | 200 `Playlist` | 404 |
| PATCH | `/playlists/:id` | `{ name }` | 200 `Playlist` | 400, 404 |
| DELETE | `/playlists/:id` | | 204 | 404 |
| POST | `/playlists/:id/tracks` | `{ trackId }` | 200 `Playlist` (no duplicates) | 400, 404 |
| DELETE | `/playlists/:id/tracks/:trackId` | | 200 `Playlist` | 404 |
| **Recommendation** | | | | |
| GET | `/recommendations?mode=personal\|discover\|liked&limit=20&variant=0[&previousFirstId=]` | | 200 `[{ track, reason }]` | 400, 502 library down |
| GET | `/recommendations/preferences` | | 200 `{ likedIds, hiddenIds }` | |
| PUT | `/recommendations/preferences` | `{ likedIds: string[], hiddenIds: string[] }` | 200 normalised preferences | 400 |
| POST | `/recommendations/feedback` | `{ trackId, action: 'like'\|'hide'\|'restore' }` | 200 preferences | 400 |

Other status codes: 413 for JSON bodies over 1 MB, 500 for unexpected errors,
502 from the gateway when the owning service is down, 404 JSON for unknown routes.

### Gateway behaviour

- **Proxy**: `/api/v1/tracks*` and `/api/v1/recents` -> library,
  `/api/v1/playlists*` -> playlist, `/api/v1/recommendations*` -> recommendation.
  Request and response bodies are piped (never buffered), so audio uploads,
  downloads and `Range`/`206` responses pass straight through.
- **CORS**: `Access-Control-Allow-Origin: *` (or `CORS_ORIGIN`); preflights
  (`OPTIONS`) answer 204 with methods `GET,PUT,POST,PATCH,DELETE,OPTIONS` and
  headers `Content-Type, Range`; `Content-Range, Accept-Ranges, Content-Length`
  are exposed to scripts.

## Event flow

1. A service changes its own data, then publishes `{ type, payload }` with
   `POST /internal/events` on the gateway (`shared/events.ts`). Publishing is
   fire-and-forget: if the gateway is down, the original request still succeeds
   and a warning is logged.
2. The gateway answers **202** immediately and delivers the event to every
   subscriber's `POST /internal/events` in parallel (`gateway/eventBus.ts`,
   subscriptions in `gateway/config.ts`). Failed deliveries are logged
   (at-most-once delivery).
3. Subscribers react on their own data.

| Event | Publisher | Payload | Subscribers |
|---|---|---|---|
| `track.deleted` | library | `{ trackId }` | playlist (removes the id from every playlist), recommendation (drops it from likes/hides) |
| `track.played` | library | `{ trackId }` | none yet (logged by the bus) |
| `playlist.changed` | playlist | `{ playlistId, change: 'upserted'\|'renamed'\|'tracks'\|'deleted' }` | none yet (logged by the bus) |

`/internal/*` routes are not proxied to services. The gateway's own
`/internal/events` is reachable on its port; that is fine for local
development (everything binds to 127.0.0.1), but restrict it (network policy or
a shared secret) before exposing the gateway publicly.

## Storage and safety

- Each service keeps its state in memory and persists it as one JSON document,
  written atomically (temp file + fsync + `rename`), so a crash never leaves a
  half-written file. A corrupt file stops the service at startup instead of
  silently wiping data.
- Audio uploads stream to a temp file and are renamed into place only when
  complete and within the size limit.
- Ids never become file paths: audio files are named by the SHA-256 of the id,
  and metadata lives inside the JSON documents (Maps in memory, so ids such as
  `__proto__` are harmless).

## Layout

```
services/
  start-all.ts            launches all four processes
  shared/                 domain bridge, errors, validation, JSON store, logger, event publisher, Express shell
  gateway/                config (routes + subscriptions), cors, proxy, eventBus, server, index
  library/                routes -> service -> store (+ range.ts), app, index
  playlist/               routes -> service -> store, app, index
  recommendation/         routes -> service -> store (+ libraryClient.ts), app, index
  test/                   node:test suites (run with `npm test`)
```
