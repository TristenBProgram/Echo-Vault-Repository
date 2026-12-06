# EchoVault Web

**Local music. Modern experience. Now in your browser.**

This branch (`feature/web-version`) runs EchoVault in a web browser, with an optional microservices backend that stores your library on a server. The original phone version and its instructions are in [README.md](README.md).

> **Status:** the web app, the layered architecture, and the backend all work. When the backend is running, the web app saves your library on it; when it isn't, the web app saves to browser storage.

## What You Need

- **Git** and **Node.js 22.13+ (22 LTS) or 24.3+ (24 LTS)**. Check with `git --version` and `node -v`.
- A browser: Chrome, Edge, Firefox, or Safari.

## Run the Web App

```bash
git clone --branch feature/web-version https://github.com/TristenBProgram/Echo-Vault-Repository.git
cd Echo-Vault-Repository
npm install
npm run web
```

Open the address it prints (usually <http://localhost:8081>), then add music in one of two ways:

- **Scan a folder**: pick a folder on your computer. The app finds every song in it, including subfolders, and adds them. Files that aren't audio, and files whose content doesn't match their extension (for example a text file renamed `.mp3`), are skipped. When it finishes it shows, for example, *Scan finished: 3 songs added, 2 skipped.* Closing the folder picker just cancels. Scanning the same folder again updates its songs instead of adding duplicates.
- **Add from Files**: pick individual audio files.

The folder scan uses the same security checks as the server scanner (see [`docs/scan-device/THREAT_MODEL.md`](docs/scan-device/THREAT_MODEL.md)). The browser only gives the app the files in the folder you picked.

### Where Your Library Is Saved

When the page opens, the web app checks whether the backend is running (it waits up to 2.5 seconds) and then uses one of two modes for the whole visit. The Home screen shows which one, just under the song count.

| Home screen says | Mode | Where songs and playlists go |
|---|---|---|
| **Synced to EchoVault server** | Server | The backend stores the songs (including their audio), playlists, play history, and likes. They appear in any browser that uses the same backend. |
| **Saved in this browser** | Browser | Browser storage only. They stay after a page reload, but they won't appear in another browser or on another computer. |

The two modes keep separate libraries. Songs you add in browser mode are not copied to the server later, and songs on the server don't show in browser mode. To switch modes, start or stop the backend and reload the page.

By default the web app looks for the backend at `http://localhost:4000/api/v1`. To use a different address, set `EXPO_PUBLIC_API_URL` before you start or build the app:

```bash
EXPO_PUBLIC_API_URL=http://192.168.1.20:4000/api/v1 npm run web
```

You can also put the line `EXPO_PUBLIC_API_URL=...` in a `.env` file in the repository root. Expo copies the value into the app when it builds it, so restart `npm run web` (or build again) after changing it.

### What Works

- Adding songs from your computer: scanning a folder, or picking files
- Playback, the mini player, and the full player screen (keyboard media keys work too)
- Library, artists, search, sorting, and removing songs
- Playlists and recommendations
- QuickTransfer: import, label, and download local files, play supported audio, and transfer MP3s to and from the music library

### Differences From the Phone App

- A browser can't scan your whole computer for music, so you pick a folder to scan (or pick files) instead. To scan folders on the server's disk, use the server scan API below.
- QuickTransfer keeps its local files and labels in this browser. Music library transfers use MP3. Converting other formats to MP3 needs the phone app.
- Exported songs go to your browser's Downloads folder instead of a share sheet.

## Run the Backend (Microservices + REST API)

The backend lives in [`services/`](services/). It is four small services, each with its own REST API and its own data.

| Service | Port | Owns |
|---|---|---|
| API gateway | 4000 | The only public entry point. Routes requests, handles CORS, and runs the event bus |
| Library service | 4001 | Tracks, uploaded audio files, and recently played songs |
| Playlist service | 4002 | Playlists |
| Recommendation service | 4003 | Liked and hidden songs, and computed recommendations |

Start it in its own terminal:

```bash
npm install --prefix services   # first time only
npm run services                # starts all four services; Ctrl+C stops them
```

Open <http://localhost:4000/api/v1/health> to check it's running. Then start the web app with `npm run web` in a second terminal (or reload the page if it's already open). The Home screen should say **Synced to EchoVault server**.

Try the API directly:

```bash
curl http://localhost:4000/api/v1/tracks
curl http://localhost:4000/api/v1/playlists
curl "http://localhost:4000/api/v1/recommendations?mode=personal"
```

The endpoint list, the event flow, and a diagram are in [`services/README.md`](services/README.md).

### Scan Music Folders on the Server

The backend can also scan folders on the computer it runs on. Set `MUSIC_DIRS` to one or more absolute folders (separated by `:`) before starting it, then call the scan API:

```bash
MUSIC_DIRS="$HOME/Music" npm run services
curl -X POST http://localhost:4000/api/v1/scans          # scan every folder in MUSIC_DIRS
curl http://localhost:4000/api/v1/scans/latest           # the last scan report
```

Found songs appear in the web app in server mode. The server never follows symbolic links and only reads inside `MUSIC_DIRS`. Details, including scanning one subfolder, are in [`services/README.md`](services/README.md#scanning-the-servers-music-folders-scan-device-cwe-59).

### Run with Docker

If you have [Docker](https://docs.docker.com/get-docker/) installed, you can run the backend in containers instead of with `npm run services`. You don't need `npm install --prefix services` for this.

```bash
docker compose up --build   # builds one image and starts the four services
docker compose down         # stops them (add -v to also delete the saved data)
```

Only the gateway's port (4000) is opened on your computer, so the web app finds it at the usual address. Each service keeps its data in its own Docker volume, so your library stays when the containers restart. The setup is in [`docker-compose.yml`](docker-compose.yml) and [`services/Dockerfile`](services/Dockerfile).

## Architecture

EchoVault follows a **Layered + Event-Driven** architecture. Calls only go down through the layers, and a small event bus carries news that several parts care about.

| Layer | Folder | Job |
|---|---|---|
| Presentation | [`src/app/`](src/app/) | Screens. They draw the UI and turn clicks into actions |
| State | [`src/stores/`](src/stores/) | One store per feature: Library, Playlist, Player, and Recommendations |
| Domain | [`src/lib/`](src/lib/) | Pure logic, such as queue order, playlist rules, and recommendation scoring |
| Data & Platform | [`src/adapters/`](src/adapters/) | The only code that touches storage, files, the network, or audio: MediaSource, Repository (local, or REST on the web), AudioEngine, and Logger |
| Event bus | [`src/events/`](src/events/) | Typed events such as `track.played`, `scan.completed`, `playlist.changed`, and `playback.error` |

Files ending in `.web.ts` (for example [`src/lib/storage.web.ts`](src/lib/storage.web.ts)) are the browser versions of a module. Expo picks them automatically when the app runs on the web. For example, [`src/adapters/repository.web.ts`](src/adapters/repository.web.ts) chooses between the backend ([`remoteRepository.ts`](src/adapters/remoteRepository.ts)) and browser storage.

## Run the Tests

```bash
npm test                              # app unit tests
npx tsc --noEmit                      # app type check
npm run lint                          # app lint
npm --prefix services test            # backend tests
npm --prefix services run typecheck   # backend type check
```

## Troubleshooting

- **`npm run web` fails or modules are missing:** run `npm install` again from the repository root.
- **The backend won't start:** make sure ports 4000 to 4003 are free, and that you ran `npm install --prefix services`.
- **Songs disappeared:** check the line under the song count on the Home screen. If it says **Saved in this browser** but you added the songs with the backend running, the backend isn't reachable: start it and reload the page. Browser storage is per browser, so clearing site data or using a private window starts with an empty browser library.
- **The Home screen says "Saved in this browser" but the backend is running:** check that <http://localhost:4000/api/v1/health> shows `"status":"ok"` (all three services `up`), and that `EXPO_PUBLIC_API_URL`, if you set it, points at the gateway and ends in `/api/v1`.
