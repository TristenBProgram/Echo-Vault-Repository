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
             |  /scans*            |               |
             v                     v               v
     +----------------+   +----------------+   +-----------------------+
     | library  :4001 |   | playlist :4002 |   | recommendation :4003  |
     | tracks, audio, |   | playlists      |   | like/hide preferences |
     | recents, scans |   |                |   |                       |
     +----------------+   +----------------+   +-----------------------+
     | data/library/  |   | data/playlist/ |   | data/recommendation/  |
     | MUSIC_DIRS (ro)|   |                |   |                       |
     +----------------+   +----------------+   +-----------------------+
             ^                                          |
             +------ GET /tracks, GET /recents ---------+   (REST, LIBRARY_URL)

  Events:  library --track.deleted--> bus --> playlist        (remove from playlists)
                                          \-> recommendation  (drop from likes/hides)
           library --track.played-->  bus (logged)
           library --scan.completed--> bus (logged)
           playlist --playlist.changed--> bus (logged)
```

| Process | Port | Owns | Data |
|---|---|---|---|
| `gateway` | 4000 | Public entry point: proxy, CORS, health, event bus | none |
| `library` | 4001 | Tracks, uploaded audio, recently played, scans of the music folders | `data/library/library.json` (incl. scanned-file locations and the last scan report), `data/library/audio/<sha256(id)>` |
| `playlist` | 4002 | Playlists | `data/playlist/playlists.json` |
| `recommendation` | 4003 | Like/hide preferences (reads tracks + recents from library over REST) | `data/recommendation/preferences.json` |

## Running

```bash
npm install --prefix services   # once (services have their own package.json + lockfile)
npm run services                # from the repo root: starts all four processes
```

`start-all.ts` spawns the four processes, prefixes their log lines
(`[library] {...}`), and stops all of them on Ctrl+C (or when any one crashes).
Then open the web app with `?sync` (for example `http://localhost:8081/?sync`) so it
uses `http://localhost:4000/api/v1`; the browser remembers this until you open it with
`?sync=off`. Without `?sync` (or a build-time `EXPO_PUBLIC_API_URL`) the web app never
contacts the server and keeps the library in the browser.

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
| `MUSIC_DIRS` | library | unset = scanning disabled. Absolute folders the server may scan, separated by `:` (the path delimiter), e.g. `MUSIC_DIRS=/music:/srv/more-music`. Each is resolved with `realpath` at startup; relative, missing and `/` entries are dropped and logged. |

## REST API

Base path `/api/v1` on the gateway and on every service. Ids are client-chosen
strings (the app uses `file://` / `content://` URIs), **URL-encoded** in paths
(`encodeURIComponent`). Ids must be 1-200 characters without control
characters. Errors are always JSON: `{ "error": { "code": "...", "message": "..." } }`.

Track = `{ id, uri, fileName?, title, artist, duration, addedAt, source: 'device'|'imported' }`.
Once audio is uploaded, the server sets `uri` to `/api/v1/tracks/<encodedId>/audio`
(also the default when a track is created without a `uri`).

ScanReport = `{ found, added, skipped: [{ path, reason }], errors: [{ path, code }], foldersVisited, durationMs, finishedAt, skippedTotal? }`.
`path` is relative to its music folder (`.` = the folder itself); absolute
server paths are never returned. `reason` is one of the scanner's skip reasons
(`SYMLINK`, `LOOP`, `OUTSIDE_APPROVED_FOLDER`, `SIGNATURE_MISMATCH`,
`UNSUPPORTED_TYPE`, `NAME_TOO_LONG`, `EMPTY_FILE`, `TOO_LARGE`, `MAX_DEPTH`,
`MAX_FILES`, ...); `code` is an OS error code such as `EACCES`. At most 1000
entries are listed (`skippedTotal` then gives the full count). A scanned
track's id is `scan-` + 40 hex characters of the SHA-256 of its real path, and
its `uri` is `/api/v1/tracks/<id>/audio`.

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
| POST | `/scans` | `{ directory?: string }` (absolute folder inside `MUSIC_DIRS`; omitted = every approved folder) | 200 ScanReport (below); accepted files become `source: 'device'` tracks; publishes `scan.completed` | 400 `invalid_path`, 403 `restricted`, 404 `not_found`, 409 `scan_in_progress`, 503 `scanning_disabled` |
| GET | `/scans/latest` | | 200 the last ScanReport (persisted across restarts) | 404 `no_scan` |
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

- **Proxy**: `/api/v1/tracks*`, `/api/v1/recents` and `/api/v1/scans*` -> library,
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
| `scan.completed` | library | `{ found, added, skipped, errors }` (counts only) | none yet (logged by the bus) |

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

## Scanning the server's music folders (Scan Device, CWE-59)

`POST /api/v1/scans` runs the app's own scanner (`src/lib/audioFileManager.ts`,
through `shared/domain.ts`) over the folders in `MUSIC_DIRS`, using a real
Node file-system port (`library/nodeFileSystem.ts`). Threat model:
[`docs/scan-device/THREAT_MODEL.md`](../docs/scan-device/THREAT_MODEL.md).

```bash
MUSIC_DIRS="$HOME/Music" npm run services
curl -X POST http://localhost:4000/api/v1/scans                       # every approved folder
curl -X POST -H 'Content-Type: application/json' \
     -d '{"directory":"/Users/me/Music/Jazz"}' http://localhost:4000/api/v1/scans
curl http://localhost:4000/api/v1/scans/latest
```

Security rules:

- **Approved folders only.** Roots are canonicalised with `realpath` at
  startup. A requested `directory` must be inside one and be its own real
  path, so a link anywhere on it is a 403, never followed.
- **Links are never followed.** The walk uses `lstat`; every symlink (file or
  folder) is skipped as `SYMLINK`, and folders are tracked by `dev:ino` so
  loops and bind mounts end the walk instead of spinning (`LOOP`).
- **Validated before anything opens it:** name length, extension, size, real
  path inside a root, then the content signature (a text file named `.mp3` is
  `SIGNATURE_MISMATCH`).
- **Safe opens: open first, check the handle.** Files are opened with
  `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` (a final-component symlink fails with
  `ELOOP`), then checked through the open handle with `fstat`: it must be a
  regular file, and when streaming, the `dev:ino` recorded at scan time.
  Nothing is checked by path before the open, so there is no check-then-use
  window (CWE-367; CodeQL `js/file-system-race`). Reads use the verified
  handle, never the path.
- **Re-checked on every stream.** `GET /tracks/:id/audio` for a scanned track
  re-resolves its real path (must be unchanged and inside a root), refuses
  links, opens with `O_NOFOLLOW` and requires the inode recorded at scan time.
  Otherwise it answers 404 and logs `[security] Refused to stream ...`.
- **No paths leak.** Absolute paths stay in `library.json`; responses use ids,
  relative paths and error codes. Clients cannot re-point a scanned track's
  `uri` or upload audio over it (409).
- **The user's files are never modified.** Deleting a scanned track removes
  only the library entry. In Docker the folder is mounted read-only.

Logs to review: `scan.finished` (counts per scan), `[security] scan.blocked`
(each skipped link, loop or escape), `[security] Blocked scan ...` and
`[security] Refused to stream ...`.

## Layout

```
services/
  start-all.ts            launches all four processes
  shared/                 domain bridge, errors, validation, JSON store, logger, event publisher, Express shell
  gateway/                config (routes + subscriptions), cors, proxy, eventBus, server, index
  library/                routes -> service / scanService -> store (+ range.ts, musicRoots.ts, nodeFileSystem.ts), app, index
  playlist/               routes -> service -> store, app, index
  recommendation/         routes -> service -> store (+ libraryClient.ts), app, index
  test/                   node:test suites (run with `npm test`)
```
