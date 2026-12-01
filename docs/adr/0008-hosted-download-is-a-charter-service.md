# ADR 0008: Hosted download is a Charter cloud service

- Status: accepted
- Date: 2026-12-02
- Supersedes: in [ADR 0007](0007-download-nodes-join-instances-and-charter-licensing.md), decisions 4–6 where they name `airkino-cloud`, Contract 3, Contract 4, the service token of Contract 5, and "Hosted download in the instance"

## Context

ADR 0007 split the paid side in two: Charter licensed instances and issued short-lived service tokens, and `airkino-cloud` ran the official download nodes, accepted attachments with those tokens, and also served a mock of Charter. The owner has since decided where each part lives:

- **Charter** (repository `saltbo/zpan-cloud`) is the commerce platform and also runs the cloud services that are sold. Hosted download is one of them. It is product-agnostic: any product line's license can include it, and a product is configuration in Charter (which editions include which services, with which limits).
- **`airkino-cloud`** keeps only Airkino's free, product-specific features, the metadata mirrors of [ADR 0006](0006-metadata-sources-through-the-airkino-cloud.md). It has no part in hosted download or licensing.

Because licensing and hosted download are one service, a second credential between them buys nothing.

## Decision

1. **Charter's hosted-download service runs the official nodes** and serves the node channel and the attachment API below. Its base URL is the `endpoint` of the `hosted_download` entry in the license's `services`. Airkino is configured only with `CHARTER_URL`.
2. **Airkino talks to Charter directly** for licensing: anonymous registration and license sync as in ADR 0007 Contract 5. Claiming an instance to an account and checkout links come later on the same identity.
3. **There is no token exchange and no service access token.** Every Airkino call to Charter, attachments included, is authenticated like license sync: `Authorization: DPoP <license certificate>` and a `DPoP` proof by the instance key, with `ath`. Entitlements and limits are the license's, which Charter already holds, so Charter meters usage and enforces limits itself.
4. **The downloader task protocol is the hosted-download service's public contract.** The join endpoint, the node session, the task frames (`task.assign`, `task.metadata`, `task.progress`, `task.failed`, `task.cancel`, `task.abort`, `stream.want`), the manifest and the direct-upload API ([ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md), [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md), [ADR 0005](0005-airkino-decides-storage-layout.md), ADR 0007 Contract 1) carry nothing specific to Airkino. A product that wants hosted download hosts a `DownloaderHub` that speaks them. They change only compatibly. The downloader's code stays in this repository for now.
5. **Task data never passes through Charter.** A node exchanges task frames, manifests and stream pieces only with the product instance, and file bytes only with that instance's storage through presigned uploads. Charter sees join requests, byte counts and abort decisions.
6. **Airkino is tested against a test double of Charter.** No mock of Charter exists elsewhere; Charter serves these endpoints itself, with simple licensing while it is being developed.

```mermaid
flowchart LR
  Admin["Administrator"] -->|Add downloader| Inst["Airkino instance"]
  Inst -->|register, sync, attachments| Charter["Charter (licensing + hosted-download)"]
  Charter -->|join.request, task.abort| Node["airkino-downloader"]
  Node -->|usage.report| Charter
  Node -->|join, WSS session, manifest| Inst
  Node -->|presigned PUT| Storage["User storage"]
```

Below, `{service}` is the `endpoint` of the license's `hosted_download` service, for example `https://charter.example/v1/hosted-download`. The shared rules of ADR 0007 (keys, DPoP proofs, problem details) apply.

## Contract 3: the node ↔ hosted-download channel

A node joins this channel when it is configured with `CLOUD_URL` (set to `{service}`) and `NODE_TOKEN` (issued by Charter to a node of its fleet). Without them there is no channel and no metering.

`GET {service}/nodes/session` with `Upgrade: websocket`, `Authorization: Bearer <NODE_TOKEN>` and a `DPoP` proof by the node key (no `ath`). Charter binds the first key that presents a token and refuses any other key for it. Text frame `ping` is answered with `pong`. Frames are JSON objects with a `type`.

Node to Charter:

- `node.hello` `{ nodeKeyThumbprint, agentVersion, platform, attachments: [{ attachmentId, instanceUrl, downloaderId }] }`, first after connecting. Only attachments that came from Charter are listed.
- `join.result` `{ requestId, attachmentId, ok: true, downloaderId }` or `{ requestId, attachmentId, ok: false, error }`.
- `attachment.revoked` `{ attachmentId, status }`, when the instance refused the attachment's session with `status` 401 or 403.
- `usage.report` `{ attachmentId, downloadId, downloadedBytes, uploadedBytes, totalBytes?, final }`, every 15 seconds for each task of a Charter attachment that moved bytes, and once with `final: true` when the task ends. Counters are cumulative for the task, so a repeated report is harmless. `downloadedBytes` counts bytes received from the swarm or HTTP source; `uploadedBytes` counts bytes sent to storage and to the stream buffer.

Charter to node:

- `cloud.welcome` `{ nodeId, serverTime }`.
- `join.request` `{ requestId, attachmentId, instanceUrl, joinUrl, joinCode }`. The node joins by `POST joinUrl` as in ADR 0007 Contract 1, saves the attachment with `source: "cloud"`, and answers `join.result`.
- `detach.request` `{ attachmentId }`. The node cancels the attachment's tasks, without telling the instance, and forgets it.
- `task.abort` `{ attachmentId, downloadId, reason }`, with `reason` such as `quota_exceeded`. The node stops the task, cleans its files and open uploads, sends `task.abort` `{ downloadId, reason }` to that instance, which marks the download canceled with that reason, and sends the task's final `usage.report`.

## Contract 4: product instance → hosted-download attachments

Every request carries `Authorization: DPoP <license certificate>` and a `DPoP` proof by the instance key with `ath`, exactly as license sync. Charter requires the license to grant `hosted_download` (otherwise `403` `entitlement-required`) and `instanceUrl` to equal the certificate's `instance_url`.

- `POST {service}/attachments` `{ instanceUrl, joinUrl, downloaderId, joinCode? }` creates or refreshes the instance's one attachment, keyed by license and instance, and returns `201` when created or `200` when refreshed, with `{ attachmentId, status, downloaderId, error? }`, where `status` is `pending`, `joined` or `failed`. For Airkino, `joinUrl` is `{instanceUrl}/api/downloaders/joins`. With a `joinCode`, Charter sends a `join.request` to one of its nodes; without one, the call only confirms the attachment.
- `GET {service}/attachments/{attachmentId}` returns the same body, or `404`.
- `DELETE {service}/attachments/{attachmentId}` detaches it and returns `204`.

## Contract 5 amended: what Airkino uses of Charter

Registration (`POST {CHARTER_URL}/v1/instances`), license sync (`POST {CHARTER_URL}/v1/license/sync`) and the license certificate are as in ADR 0007. The license's `services` entries are `{ key, endpoint }`; `audience` is dropped. `POST /v1/oauth/token` and Charter's JWKS are not part of Airkino's contract.

## Hosted download in the instance

On every scheduled run and when an administrator refreshes the license, the instance syncs and then:

- **While the license grants `hosted_download` and lists its service**, it makes sure one enabled `airkino_cloud` downloader exists and calls `POST {service}/attachments`, adding a fresh one-hour join code whenever the downloader has no bound node key. The downloader is created and removed only by this process; an administrator sees it but cannot add, edit or delete it.
- **When the entitlement is gone**, it disables the downloader, removes its node key and unused join codes, closes its sessions, and fails its unfinished downloads with the reason `entitlement_ended`, so users can retry them on another downloader. Charter has already stopped serving the attachment; the official node learns of the revocation from the refused session and reports `attachment.revoked`.

## Consequences

- An instance holds one credential for everything paid: its key and the license certificate bound to it.
- Hosted download can be sold to another product line without code in Airkino or a new service, as long as that product's hub speaks the downloader task protocol.
- The task protocol is now a public contract between repositories. Moving the downloader out of this repository later changes where it is built, not what it speaks.
