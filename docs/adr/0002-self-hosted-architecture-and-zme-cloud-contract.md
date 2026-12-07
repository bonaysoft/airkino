# ADR 0002: Self-hosted direct-upload architecture and zme-cloud integration contract

> The project was renamed from ZME to Airkino after this decision was recorded; the text below keeps the original name.

- Status: partly superseded by [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md) (media bytes through the Worker for streaming; opt-in Knaben) [ADR 0005](0005-airkino-decides-storage-layout.md) (Airkino lays out archived files; the agent reports a manifest instead of creating upload sessions), and [ADR 0006](0006-metadata-sources-through-airmeta.md) (Contract 1: every metadata provider reads the AirMeta mirror or the provider itself), and [ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md) (Contracts 2 and 4, and the `AGENT_TOKEN` session credential of Contract 3: nodes join instances with their own keys, and hosted download is a cloud entitlement served by `airkino-cloud`)
- Date: 2026-11-30
- Decision owners: ZME maintainers
- Release impact: additive self-hosted execution baseline and forward protocol contract for the separate `zme-cloud` repository

## Context

ZME runs on Cloudflare Workers, D1, and Durable Objects as a lightweight media discovery and acquisition control plane. Workers are not suited to long-running BitTorrent downloads or proxying multi-gigabyte media payloads, and self-hosted operators frequently run download nodes behind home NAT where inbound port forwarding is undesirable.

At the same time, ZME must work out of the box for self-hosted users with minimal setup while preserving clean protocol seams for a future hosted companion service (`zme-cloud`) maintained in a separate repository. Adding hosted services later must not require rewriting ZME's core domain or maintaining a forked download worker.

## Decision

ZME separates control-plane orchestration from data-plane execution and keeps commercial hosting concerns out of this repository:

1. **Storage credentials stay on the instance.** Storage backends (`s3`, `zpan`, `google_drive`, `onedrive`) keep every credential encrypted at rest and never hand one to a download node, which receives only task-scoped upload tokens and short-lived presigned URLs. [rule: airkino/storage-credentials-stay-on-instance]

The always-on, undeletable built-in Knaben indexer this decision also made was replaced by opt-in indexers in [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md). The second decision, TMDB connections, is now [ADR 0006](0006-metadata-sources-through-airmeta.md)'s.

3. **The download node dials out and uploads straight to storage.** The standalone Go node in `downloader/` opens no inbound port: it connects outbound over WebSocket to `DownloaderHub`, receives task-scoped upload tokens, and sends each file to the target storage through presigned URLs. [rule: airkino/node-dials-out] [rule: airkino/storage-credentials-stay-on-instance]

The fourth decision, that a separate `zme-cloud` would terminate the same protocol and own quotas, was replaced by download nodes that join instances ([ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md)) and by hosted download as a cloud service ([ADR 0008](0008-hosted-download-is-a-cloud-service.md)).

The WebSocket frames and the direct-upload API first written down here are defined by `downloader/`, `server/durable-objects/downloader-hub.ts` and the OpenAPI document. The quota contracts were replaced by ADRs 0007, 0008 and 0014.

## Consequences

- Self-hosted operators can run the full discovery-to-cloud-storage loop (Knaben + TMDB + `zme_agent` container + S3/ZPan/Google Drive/OneDrive) with zero dependency on `zme-cloud`.
- Adding `zme-cloud` later requires only wiring `ZME_CLOUD_TMDB_BASE_URL` and implementing the `zme_cloud` downloader gateway against the frozen HTTP/WebSocket task protocol, with zero changes to `downloader/` or storage adapters.
- Protocol changes to WebSocket frames or `/api/downloads/{downloadId}/uploads` are now cross-repository contracts and must remain backward-compatible once `zme-cloud` is deployed.
