# Airkino Downloader (`airkino-downloader`)

Pure-outbound self-hosted download & direct-upload worker for [Airkino](https://github.com/bonaysoft/airkino).

## Highlights

- **Zero inbound ports**: connects outbound over WSS (`GET /api/downloaders/{downloaderId}/session`) with `ping`/`pong` keepalive and exponential backoff reconnect — works behind home NAS/NAT without port forwarding.
- **Zero storage credentials**: receives task-scoped short-lived upload tokens and presigned URLs from Airkino, never stores S3 or cloud-drive secrets.
- **Built-in download engines**: Magnet and Torrent URL downloads run on an embedded BitTorrent engine ([anacrolix/torrent](https://github.com/anacrolix/torrent), including BEP 19 web seeds), and HTTP direct links on a resumable HTTP engine. Both report metadata (`infoHash`, `totalBytes`) and throttled progress, and clean up on `task.cancel` / `task.abort`. No external `aria2c` or other daemon is needed.
- **Streaming while downloading**: when a player waits at a position of a torrent file, Airkino sends `stream.want`; the agent raises the priority of the pieces from there on and uploads each verified piece to Airkino's stream buffer as it completes.
- **Optional seeding**: by default a torrent stops and its files are removed as soon as it is archived. Set `AIRKINO_SEED_RATIO` and/or `AIRKINO_SEED_TIME` to keep seeding until either limit is reached.
- **Media organizer**: filters out non-media junk files (`.nfo`, `.txt`, posters, samples) and formats Emby/Plex-compatible relative paths (`Movies/...`, `TV/.../Season XX/...`, `Music/...`).
- **Every media file archived**: each video or audio file of a download is uploaded, so every episode of a season pack lands in storage. Each upload reports its file index in the torrent (`fileIdx`) and the download's file count (`fileCount`); Airkino completes the download once all of them are archived.
- **Concurrent multipart direct uploader**: streams slices via `io.SectionReader` with retry, `part-grants` renewal, instant-upload skip, and both per-part presigned PUT (S3/ZPan) and single-URL `Content-Range` PUT (Google Drive/OneDrive).

## Quick Start

1. In Airkino, go to **Downloaders** -> **Add downloader** -> choose **Airkino Agent** and save.
2. Open the new **Airkino Agent** card and click **Issue token** to obtain your `UPSTREAM_URL` and one-time `AGENT_TOKEN`.
3. Run the container (or use [docker-compose.yml](./docker-compose.yml)):

```bash
docker run -d \
  --name airkino-downloader \
  --restart unless-stopped \
  -e UPSTREAM_URL="wss://<your-airkino-host>/api/downloaders/<downloader-id>/session" \
  -e AGENT_TOKEN="<your-agent-token>" \
  -v airkino-downloader-data:/data/downloads \
  ghcr.io/bonaysoft/airkino-agent:latest
```

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `UPSTREAM_URL` | Yes | — | Full WSS session URL (`wss://<host>/api/downloaders/<id>/session`) or Airkino base URL when `DOWNLOADER_ID` is set. |
| `AGENT_TOKEN` | Yes | — | One-time bearer token issued from Airkino's Airkino Agent page. |
| `DOWNLOADER_ID` | No | — | Required only if `UPSTREAM_URL` is a base URL without `/api/downloaders/{id}/session`. |
| `DOWNLOAD_DIR` | No | `/data/downloads` | Temporary working directory for active downloads (cleaned after upload or cancel). |
| `AIRKINO_SEED_RATIO` | No | `0` (no ratio limit) | Keep seeding an archived torrent until it has uploaded this many times its size, e.g. `1.5`. Flag: `-seed-ratio`. |
| `AIRKINO_SEED_TIME` | No | `0` (no time limit) | Keep seeding an archived torrent for this long, e.g. `30m` or `24h`. Flag: `-seed-time`. |
| `UPLOAD_CONCURRENCY` | No | `4` | Concurrent multipart upload workers. |
| `PART_SIZE_BYTES` | No | `8388608` (8 MiB) | Preferred part size requested when creating upload sessions. |
| `PROGRESS_INTERVAL` | No | `2s` | Minimum interval between `task.progress` updates. |
| `PING_INTERVAL` | No | `25s` | WebSocket `ping` keepalive interval. |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn`, or `error`. |

When neither seeding limit is set, the agent does not seed. When one is set, seeding stops at that limit; when both are set, it stops at whichever is reached first. A flag overrides its environment variable. Files of a seeding torrent stay in `DOWNLOAD_DIR` until seeding stops, and are removed when the agent shuts down.

## Building Locally

```bash
cd downloader
go test ./...
docker build -t airkino-agent:local .
```
