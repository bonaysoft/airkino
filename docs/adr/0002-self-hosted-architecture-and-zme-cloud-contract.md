# ADR 0002: Self-hosted direct-upload architecture and zme-cloud integration contract

> The project was renamed from ZME to Airkino after this decision was recorded; the text below keeps the original name.

- Status: partly superseded by [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md) (media bytes through the Worker for streaming; opt-in Knaben) [ADR 0005](0005-airkino-decides-storage-layout.md) (Airkino lays out archived files; the agent reports a manifest instead of creating upload sessions), and [ADR 0006](0006-metadata-sources-through-the-airkino-cloud.md) (Contract 1: every metadata provider reads the cloud mirror or the provider itself), and [ADR 0007](0007-download-nodes-join-instances-and-charter-licensing.md) (Contracts 2 and 4, and the `AGENT_TOKEN` session credential of Contract 3: nodes join instances with their own keys, and hosted download is a Charter entitlement served by `airkino-cloud`)
- Date: 2026-11-30
- Decision owners: ZME maintainers
- Release impact: additive self-hosted execution baseline and forward protocol contract for the separate `zme-cloud` repository

## Context

ZME runs on Cloudflare Workers, D1, and Durable Objects as a lightweight media discovery and acquisition control plane. Workers are not suited to long-running BitTorrent downloads or proxying multi-gigabyte media payloads, and self-hosted operators frequently run download nodes behind home NAT where inbound port forwarding is undesirable.

At the same time, ZME must work out of the box for self-hosted users with minimal setup while preserving clean protocol seams for a future hosted companion service (`zme-cloud`) maintained in a separate repository. Adding hosted services later must not require rewriting ZME's core domain or maintaining a forked download worker.

## Decision

ZME separates control-plane orchestration from data-plane execution and keeps commercial hosting concerns out of this repository behind four narrow contracts:

1. **Zero-setup self-hosted control plane.** Built-in Knaben (`builtin-knaben`) is auto-enabled for torrent search without requiring Prowlarr, protected from deletion (`409 Conflict`), independently toggleable, and degrades gracefully on upstream 429/5xx errors with structured logging. Storage backends (`s3`, `zpan`, `google_drive`, `onedrive`) keep all credentials encrypted at rest under `CONNECTOR_CREDENTIALS_SECRET` and never expose them to download workers.
2. **TMDB dual mode (`managed` and `custom`).** ZME defaults to `managed` mode when `ZME_CLOUD_TMDB_BASE_URL` is configured and allows switching to `custom` mode (direct `https://api.themoviedb.org/3` with the operator's own Bearer key) at any time.
3. **Pure-outbound `downloader/` worker and direct-to-storage uploads.** The standalone Go + embedded loopback `aria2c` worker (`downloader/`) connects outbound over WebSocket to `DownloaderHub`, receives task-scoped upload tokens, organizes downloaded media, and streams parts directly to the target storage via presigned URLs.
4. **Protocol-level reuse for `zme-cloud`.** The future `zme-cloud` repository reuses the exact same `downloader/` binary/container and WebSocket + direct-upload protocol, adding multi-tenant scheduling, free-tier/paid quota accounting, and `task.abort` enforcement purely on the `zme-cloud` control plane.

## Architecture overview

```mermaid
flowchart LR
  User["Browser / Agent"] -->|OIDC / DPoP| ZME["ZME Worker + D1"]
  ZME -->|Search| Knaben["Knaben / Prowlarr"]
  ZME -->|Metadata| TMDB["TMDB (managed proxy or direct)"]
  ZME -->|assign / cancel / abort| Hub["DownloaderHub DO (WSS)"]
  Worker["downloader/ (Go + aria2c)"] -->|Outbound WSS| Hub
  Worker -->|POST /uploads, part-grants, PUT completion| ZME
  Worker -->|Direct PUT parts| Storage["S3 / ZPan / Google Drive / OneDrive"]
```

Media bytes never traverse Cloudflare Workers. ZME only signs short-lived upload grants and records state transitions in D1.

## Contract 1: TMDB managed proxy

Runtime readiness is exposed to the SPA via `GET /api/config` (`Cache-Control: private, no-store`):

```json
{
  "tmdb": {
    "mode": "managed",
    "managedAvailable": true,
    "configured": true,
    "language": "zh-CN"
  }
}
```

- **`managed` mode**: ZME sends standard TMDB v3 requests to `ZME_CLOUD_TMDB_BASE_URL` (HTTPS required outside explicit local development; no credentials, query string, or fragment in the base URL). When `ZME_CLOUD_TMDB_BASE_URL` is unset, `managedAvailable` is `false` and TMDB calls fail explicitly, guiding the operator to switch to `custom` mode.
- **`custom` mode**: ZME connects directly to `https://api.themoviedb.org/3` using the encrypted API key stored in `media_sources`.
- **`zme-cloud` obligation**: The official TMDB proxy mounted at `ZME_CLOUD_TMDB_BASE_URL` must mirror TMDB v3 paths, response schemas, and HTTP status semantics while owning upstream TMDB credentials, response caching, and rate-limit protection internally. ZME's `tmdbMediaProvider` carries no `zme-cloud`-specific branches.

## Contract 2: `zme_cloud` downloader and quota/plan entry points

`DOWNLOADER_KINDS` reserves `zme_cloud` alongside `zme_agent`, `aria2`, `qbittorrent`, `transmission`, and `zpan`. In this repository, `zmeCloudDownloaderGateway` is an explicit stub that rejects submission and health probes until `zme-cloud` is connected.

When `zme-cloud` is integrated:

- **Zero storage credentials on `zme-cloud`**: ZME issues the same task-scoped `uploadToken` and `uploadBaseUrl` (`{origin}/api/downloads/{downloadId}/uploads`) used by `zme_agent`. `zme-cloud` workers request presigned grants from ZME and upload directly to the user's configured storage without ever receiving S3 keys or OAuth refresh tokens.
- **Free tier and paid plan entry points**: Quota balances, free-tier allowances, and subscription/upgrade flows belong to `zme-cloud`, not ZME's D1 schema. ZME surfaces them through non-sensitive metadata (downloader health/quota status such as remaining bytes, active concurrency limit, and an external plan/upgrade URL) and maps quota rejection responses (HTTP `402` / `429` or `task.abort` with `reason: "quota_exceeded"`) to actionable UI states.

## Contract 3: Zero-modification reuse of `downloader/` and WebSocket protocol

`downloader/` requires only `UPSTREAM_URL` and `AGENT_TOKEN`, exposes no inbound HTTP ports, and binds its embedded `aria2c` RPC strictly to `127.0.0.1`. Because `zme-cloud` terminates the same WebSocket session contract as ZME's `DownloaderHub` Durable Object, the unmodified `zme-downloader` container image runs both as a user's self-hosted NAS agent and as a managed node in `zme-cloud`'s worker pool.

### WebSocket session and framing

- **Endpoint**: `GET /api/downloaders/{downloaderId}/session` with `Authorization: Bearer <AGENT_TOKEN>` and `Upgrade: websocket`.
- **Keepalive**: Text frame `ping` receives `pong` (handled via Cloudflare WebSocket Hibernation auto-response on `DownloaderHub`).
- **Hub to Worker frames**:
  - `hub.welcome`: `{ type, downloaderId, serverTime }` — confirms session activation and flushes queued assignments.
  - `hub.error`: `{ type, detail }` — invalid frame notification.
  - `task.assign`: `{ type, downloadId, storageId, uploadToken, uploadBaseUrl, resource: { sourceType, uri, title?, targetFolder?, mediaMeta? }, mediaMeta?, issuedAt }` — dispatches a download (`sourceType` is `magnet`, `torrent_url`, or `http`).
  - `task.cancel`: `{ type, downloadId, reason? }` — user-initiated cancellation.
  - `task.abort`: `{ type, downloadId, reason? }` — control-plane forced termination (such as quota exhaustion).
- **Worker to Hub frames**:
  - `worker.hello`: `{ type, agentVersion?, capabilities?, platform? }` — sent immediately after connecting.
  - `task.metadata`: `{ type, downloadId, infoHash?, totalBytes?, name? }` — emitted once source metadata is resolved.
  - `task.progress`: `{ type, downloadId, stage: "downloading" | "uploading", downloadedBytes?, storageUploadedBytes?, totalBytes?, downloadBps?, storageUploadBps? }` — throttled progress updates.
  - `task.failed`: `{ type, downloadId, error }` — terminal execution failure.
  - `task.cancel` / `task.abort`: `{ type, downloadId, reason? }` — confirms local stop and cleanup.

### Direct-upload HTTP contract

All upload endpoints authenticate with `Authorization: Bearer <uploadToken>`, which is HMAC-bound to `(downloadId, storageId, downloaderId, userId)`.

| Operation | Purpose |
| --- | --- |
| `POST /api/downloads/{downloadId}/uploads` | Create multipart/resumable upload session (`fileName`, `contentType?`, `totalBytes`, `partSizeBytes?`, optional `Idempotency-Key`). Returns initial part grants or `status: "completed"` for provider instant upload (ZPan). |
| `POST /api/downloads/{downloadId}/uploads/{uploadId}/part-grants` | Issue fresh presigned grants for additional or expired 1-based part numbers. Supports both per-part PUT URLs (S3, ZPan) and single-URL `Content-Range` chunks (Google Drive, OneDrive). |
| `PUT /api/downloads/{downloadId}/uploads/{uploadId}/completion` | Finalize provider upload with uploaded `{ partNumber, etag }[]` and mark the ZME download `completed`. |
| `PUT /api/downloads/{downloadId}/uploads/{uploadId}/cancellation` | Abort the provider multipart upload when a task fails or is canceled. |

## Contract 4: Metering and quota abort boundary

Billing and quota enforcement never live inside `downloader/`. The `zme-cloud` control plane is the sole metering authority and drives enforcement through the existing protocol frames:

1. **Admission check**: On `task.metadata`, `zme-cloud` compares `totalBytes` against the tenant's remaining quota and policy limits.
2. **Streaming accounting**: On each `task.progress`, `zme-cloud` accounts for monotonic `downloadedBytes` and `storageUploadedBytes` deltas, reconciling final billable bytes upon upload completion or termination.
3. **Forced abort**: If a tenant exhausts quota mid-transfer or exceeds policy limits, `zme-cloud` sends `task.abort` with a machine-readable `reason` (for example `quota_exceeded`). `downloader/` cancels `aria2c` or the in-flight HTTP upload immediately, deletes its task working directory, aborts any open upload session, and echoes `task.abort`.

Self-hosted ZME `DownloaderHub` supports the same `task.abort` handling (marking the download `canceled` with the provided `reason`) without implementing any quota or billing logic.

## Security and boundary controls

| Boundary | Control |
| --- | --- |
| Storage credential isolation | Credentials stay encrypted in ZME D1; workers only receive task-scoped `uploadToken` and short-lived presigned part URLs. |
| Network exposure | `downloader/` makes outbound WSS/HTTPS requests only; no inbound ports are opened on user NAS/home hosts. |
| Token scope | `uploadToken` is verified against exact `downloadId` and `storageId`; cross-task or cross-storage use returns `403`. |
| Metering integrity | Quota checks and `task.abort` decisions are computed exclusively by `zme-cloud`'s control plane, never trusted to worker-side enforcement. |
| Repository separation | Commercial billing, multi-tenant fleet scheduling, and managed TMDB proxy code live exclusively in `zme-cloud`. |

## Consequences

- Self-hosted operators can run the full discovery-to-cloud-storage loop (Knaben + TMDB + `zme_agent` container + S3/ZPan/Google Drive/OneDrive) with zero dependency on `zme-cloud`.
- Adding `zme-cloud` later requires only wiring `ZME_CLOUD_TMDB_BASE_URL` and implementing the `zme_cloud` downloader gateway against the frozen HTTP/WebSocket contracts above, with zero changes to `downloader/` or storage adapters.
- Protocol changes to WebSocket frames or `/api/downloads/{downloadId}/uploads` are now cross-repository contracts and must remain backward-compatible once `zme-cloud` is deployed.
