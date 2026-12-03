# Airkino Downloader (`airkino-downloader`)

Pure-outbound self-hosted download & direct-upload worker for [Airkino](https://github.com/bonaysoft/airkino).

## Highlights

- **Zero inbound ports**: connects outbound over WSS (`GET /api/downloaders/{downloaderId}/session`), authenticated by a DPoP proof from the node key on every connect, with `ping`/`pong` keepalive and exponential backoff reconnect — works behind home NAS/NAT without port forwarding.
- **Zero storage credentials**: receives task-scoped short-lived upload tokens and presigned URLs from Airkino, never stores S3 or cloud-drive secrets.
- **Built-in download engines**: Magnet and Torrent URL downloads run on an embedded BitTorrent engine ([anacrolix/torrent](https://github.com/anacrolix/torrent), including BEP 19 web seeds), and HTTP direct links on a resumable HTTP engine. Both report metadata (`infoHash`, `totalBytes`) and throttled progress, and clean up on `task.cancel` / `task.abort`. No external `aria2c` or other daemon is needed.
- **Streaming while downloading**: when a player waits at a position of a torrent file, Airkino sends `stream.want`; the agent raises the priority of the pieces from there on and uploads each verified piece to Airkino's stream buffer as it completes.
- **Optional seeding**: by default a torrent stops and its files are removed as soon as it is archived. Set `AIRKINO_SEED_RATIO` and/or `AIRKINO_SEED_TIME` to keep seeding until either limit is reached.
- **Airkino decides the layout**: when a download finishes, the agent reports every file it fetched to `manifestUrl`. Airkino keeps the media files, chooses each one's storage path, and answers with an upload session per file; the agent sends each file's bytes to its session ([ADR 0005](../docs/adr/0005-airkino-decides-storage-layout.md)).
- **Concurrent multipart direct uploader**: streams slices via `io.SectionReader` with retry, `part-grants` renewal, instant-upload skip, and both per-part presigned PUT (S3/ZPan) and single-URL `Content-Range` PUT (Google Drive/OneDrive).

## Quick Start

A node has its own Ed25519 key, created on first start in `STATE_DIR`, and joins an Airkino instance with a one-time join code ([ADR 0007](../docs/adr/0007-download-nodes-join-instances-and-cloud-licensing.md)). Airkino stores the node's public key, never a secret it issued.

1. In Airkino, go to **System > Downloaders**, click **Add downloader**, and give it a name. Saving it shows the downloader's **join token**, `<instance-url>#<join-code>`, which works once within 24 hours. **New join code** on the downloader issues another and makes unused ones stop working.
2. Start the node with the join token in `AIRKINO_JOIN`, using [docker-compose.yml](./docker-compose.yml):

```bash
AIRKINO_JOIN='https://<your-airkino-host>#akj_...' docker compose up -d
```

A node that is already running joins without a restart:

```bash
docker exec airkino-downloader airkino-downloader join https://<your-airkino-host> akj_...
```

One node can join several instances, one downloader on each: run the join again with another instance's token, or list several tokens in `AIRKINO_JOIN`. The node keeps one session per attachment, each reconnecting on its own, and picks up an attachment that `airkino-downloader join` saved while it runs. Each attachment has its own working directory under `DOWNLOAD_DIR`, so two instances never share a task or a file, and each task uploads only to the storage of the instance that assigned it.

The node keeps its key and attachments in `STATE_DIR`, so that directory must persist. A node that loses it has to join again with a new code. Joining a downloader again, from this node or another, replaces the key bound to it and closes the old key's session.

## Hosted download

A hosted-download service, such as the cloud's, runs its own nodes and steers them over a channel ([ADR 0008](../docs/adr/0008-hosted-download-is-a-cloud-service.md), Contract 3). Such a node is configured with the service endpoint in `CLOUD_URL` and the token the service issued for it in `NODE_TOKEN`:

```bash
CLOUD_URL=https://cloud.example/v1/hosted-download NODE_TOKEN=... docker compose up -d
```

Over the channel the service has the node join instances with join codes, and the node saves those attachments with source `cloud`. The service decides when each hosted task runs (ADR 0014): it tells the node to start a download, and the node claims that task from the instance over its session. A node runs a cloud attachment's task only as the answer to a claim of its own; a task the instance assigns or resumes unclaimed is refused with `not_claimed`. When the instance refuses a claim, or the node cannot reach it, the node tells the service the task did not run. For these tasks the node reports the bytes it downloaded and uploaded every 15 seconds, once when a task is paused and once when it ends, and the service can abort a task when the account runs out of monthly bytes or loses the service, with the reason `quota_exceeded`, which the instance then shows on the canceled download. Manifests, stream pieces and file bytes still go only to the instance and its storage. A node without `CLOUD_URL` and `NODE_TOKEN` opens no channel and meters nothing.

An instance can pause any node's task: the node stops the transfer and keeps what it downloaded until the task is resumed, when a torrent checks the pieces it kept and fetches only the rest. A self-hosted node's task resumes when its instance says so; a hosted one resumes when the service starts it again. A paused task's data is kept while the node runs, and deleted when the task is canceled or the node stops.

## Upgrading an agent set up with an agent token

An agent configured with `UPSTREAM_URL` and `AGENT_TOKEN` keeps those settings when its image is updated. On its first start the node exchanges the token for its own key, saves the attachment in `STATE_DIR`, and from then on connects with the key. The exchange retires the token, so it no longer opens a session anywhere, and `AGENT_TOKEN` can be removed from the configuration.

Mount a volume at `/data` before updating, as [docker-compose.yml](./docker-compose.yml) does. A node whose `STATE_DIR` is lost after the exchange cannot exchange the spent token again, stops with an error, and has to join with a new join code. Instances accept the old token sessions for one more release only.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `AIRKINO_JOIN` | No | — | Join tokens, separated by commas. Each is joined once; a token whose instance this node already joined is skipped. |
| `CLOUD_URL`, `NODE_TOKEN` | No | — | The endpoint of a hosted-download service and this node's token for it; set both or neither. See [Hosted download](#hosted-download). |
| `STATE_DIR` | No | `/data/state` | Holds the node key (`node.key`, PKCS#8 PEM) and `attachments.json`. |
| `UPSTREAM_URL`, `AGENT_TOKEN`, `DOWNLOADER_ID` | No | — | The settings of an agent configured before join codes, read only to [move it to a node key](#upgrading-an-agent-set-up-with-an-agent-token). |
| `DOWNLOAD_DIR` | No | `/data/downloads` | Temporary working directory for active downloads, one subdirectory per attachment (cleaned after upload or cancel). |
| `AIRKINO_SEED_RATIO` | No | `0` (no ratio limit) | Keep seeding an archived torrent until it has uploaded this many times its size, e.g. `1.5`. Flag: `-seed-ratio`. |
| `AIRKINO_SEED_TIME` | No | `0` (no time limit) | Keep seeding an archived torrent for this long, e.g. `30m` or `24h`. Flag: `-seed-time`. |
| `UPLOAD_CONCURRENCY` | No | `4` | Concurrent multipart upload workers. |
| `PART_SIZE_BYTES` | No | `8388608` (8 MiB) | Preferred part size requested when creating upload sessions. |
| `PROGRESS_INTERVAL` | No | `2s` | Minimum interval between `task.progress` updates. |
| `PING_INTERVAL` | No | `25s` | WebSocket `ping` keepalive interval. |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn`, or `error`. |

The node is named after its host name, which `docker run --hostname` sets. When an instance refuses the node's session with `401` or `403`, the node drops that attachment and logs it; its other attachments keep running.

When neither seeding limit is set, the agent does not seed. When one is set, seeding stops at that limit; when both are set, it stops at whichever is reached first. A flag overrides its environment variable. Files of a seeding torrent stay in `DOWNLOAD_DIR` until seeding stops, and are removed when the agent shuts down.

## Building Locally

```bash
cd downloader
go test ./...
docker build -t airkino-agent:local .
```
