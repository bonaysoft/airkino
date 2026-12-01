# Airkino Downloader (`airkino-downloader`)

Pure-outbound self-hosted download & direct-upload worker for [Airkino](https://github.com/bonaysoft/airkino).

## Highlights

- **Zero inbound ports**: connects outbound over WSS (`GET /api/downloaders/{downloaderId}/session`) with `ping`/`pong` keepalive and exponential backoff reconnect — works behind home NAS/NAT without port forwarding.
- **Zero storage credentials**: receives task-scoped short-lived upload tokens and presigned URLs from Airkino, never stores S3 or cloud-drive secrets.
- **aria2c execution**: handles Magnet, Torrent URL, and HTTP downloads with metadata (`infoHash`, `totalBytes`), throttled progress reporting, and clean `task.cancel` / `task.abort` cleanup.
- **Media organizer**: filters out non-media junk files (`.nfo`, `.txt`, posters, samples) and formats Emby/Plex-compatible relative paths (`Movies/...`, `TV/.../Season XX/...`, `Music/...`).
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
| `ARIA2_RPC_URL` | No | embedded loopback `aria2c` | External aria2 JSON-RPC endpoint if you prefer not to use the bundled `aria2c`. |
| `ARIA2_RPC_SECRET` | No | auto-generated | RPC secret for external or embedded `aria2c`. |
| `UPLOAD_CONCURRENCY` | No | `4` | Concurrent multipart upload workers. |
| `PART_SIZE_BYTES` | No | `8388608` (8 MiB) | Preferred part size requested when creating upload sessions. |
| `PROGRESS_INTERVAL` | No | `2s` | Minimum interval between `task.progress` updates. |
| `PING_INTERVAL` | No | `25s` | WebSocket `ping` keepalive interval. |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn`, or `error`. |

## Building Locally

```bash
cd downloader
go test ./...
docker build -t airkino-agent:local .
```
