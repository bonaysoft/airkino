# ADR 0008: Hosted download is a cloud service

- Status: accepted; amended by [ADR 0011](0011-instances-belong-to-cloud-accounts.md); its `CLOUD_URL` replaced by the built-in origin in [ADR 0012](0012-cloud-origin-is-built-in.md); Contract 4's one node per attachment and the node protocol amended by [ADR 0014](0014-two-layer-download-scheduling.md)
- Date: 2026-12-02
- Supersedes: in [ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md), decisions 4–6 where they name `airkino-cloud`, Contract 3, Contract 4, Contract 5, and "Hosted download in the instance"

## Context

ADR 0007 split the paid side in two: The cloud licensed instances and issued short-lived service tokens, and `airkino-cloud` ran the official download nodes, accepted attachments with those tokens, and also served a mock of the cloud. The owner has since decided where each part lives:

- **The cloud** is the commerce platform and also runs the cloud services that are sold. Hosted download is one of them. It is product-agnostic: any product line's license can include it, and a product is configuration in the cloud (which editions include which services, with which limits).
- **AirMeta** serves the metadata mirrors of [ADR 0006](0006-metadata-sources-through-airmeta.md). It has no part in hosted download or licensing.

Because licensing and hosted download are one service, a second credential between them buys nothing.

## Decision

1. **The cloud's hosted-download service runs the official nodes** and serves the node channel and the attachment API below. Its base URL is the `endpoint` of the `hosted_download` entry in the license's `services`. Airkino is configured only with `CLOUD_URL`.
2. **Airkino talks to the cloud directly, and an anonymous instance has no license.** Airkino registers its instance key with the cloud on first start and syncs periodically. Registration creates only the instance. A license, with its certificate, exists only after a purchase or a manual grant by a cloud administrator, which stands in for payment while it is not built. Claiming an instance to an account and checkout come later; a purchased license is bound to the instance.
3. **The instance key is the only credential.** Every Airkino call to the cloud, attachments included, carries a `DPoP` proof by the instance key and no `Authorization` header; the cloud finds the instance by the proof key's thumbprint and resolves its license. There is no token exchange and no service access token. Entitlements and limits are the license's, which the cloud already holds, so the cloud meters usage and enforces limits itself.
4. **The downloader task protocol is the hosted-download service's public contract.** The join endpoint, the node session, the task frames (`task.assign`, `task.metadata`, `task.progress`, `task.failed`, `task.cancel`, `task.abort`, `stream.want`), the manifest and the direct-upload API ([ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md), [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md), [ADR 0005](0005-airkino-decides-storage-layout.md), ADR 0007 Contract 1) carry nothing specific to Airkino. A product that wants hosted download hosts a `DownloaderHub` that speaks them. They change only compatibly. The downloader's code stays in this repository for now.
5. **Task data never passes through the cloud.** A node exchanges task frames, manifests and stream pieces only with the product instance, and file bytes only with that instance's storage through presigned uploads. The cloud sees join requests, byte counts and abort decisions.
6. **Airkino is tested against a test double of the cloud.** No mock of the cloud exists elsewhere; the cloud serves these endpoints itself, with simple licensing while it is being developed.

```mermaid
flowchart LR
  Admin["Administrator"] -->|Add downloader| Inst["Airkino instance"]
  Inst -->|register, sync, attachments| Platform["The cloud (licensing + hosted-download)"]
  Platform -->|join.request, task.abort| Node["airkino-downloader"]
  Node -->|usage.report| Platform
  Node -->|join, WSS session, manifest| Inst
  Node -->|presigned PUT| Storage["User storage"]
```

Below, `{service}` is the `endpoint` of the synced license's `hosted_download` service, for example `https://cloud.example/v1/hosted-download`. The shared rules of ADR 0007 (keys, DPoP proofs, problem details) apply.

## Contract 3: the node ↔ hosted-download channel

A node joins this channel when it is configured with `CLOUD_URL` (set to `{service}`) and `NODE_TOKEN` (issued by the cloud to a node of its fleet). Without them there is no channel and no metering.

`GET {service}/nodes/session` with `Upgrade: websocket`, `Authorization: Bearer <NODE_TOKEN>` and a `DPoP` proof by the node key (no `ath`). The cloud binds the first key that presents a token and refuses any other key for it. Text frame `ping` is answered with `pong`. Frames are JSON objects with a `type`.

Node to the cloud:

- `node.hello` `{ nodeKeyThumbprint, agentVersion, platform, attachments: [{ attachmentId, instanceUrl, downloaderId }] }`, first after connecting. Only attachments that came from the cloud are listed.
- `join.result` `{ requestId, attachmentId, ok: true, downloaderId }` or `{ requestId, attachmentId, ok: false, error }`.
- `attachment.revoked` `{ attachmentId, status }`, when the instance refused the attachment's session with `status` 401 or 403.
- `usage.report` `{ attachmentId, downloadId, downloadedBytes, uploadedBytes, totalBytes?, final }`, every 15 seconds for each task of a cloud attachment that moved bytes, and once with `final: true` when the task ends. Counters are cumulative for the task, so a repeated report is harmless. `downloadedBytes` counts bytes received from the swarm or HTTP source; `uploadedBytes` counts bytes sent to storage and to the stream buffer.

The cloud to node:

- `cloud.welcome` `{ nodeId, serverTime }`.
- `join.request` `{ requestId, attachmentId, instanceUrl, joinUrl, joinCode }`. The node joins by `POST joinUrl` as in ADR 0007 Contract 1, saves the attachment with `source: "cloud"`, and answers `join.result`.
- `detach.request` `{ attachmentId }`. The node cancels the attachment's tasks, without telling the instance, and forgets it.
- `task.abort` `{ attachmentId, downloadId, reason }`, with `reason` such as `quota_exceeded`. The node stops the task, cleans its files and open uploads, sends `task.abort` `{ downloadId, reason }` to that instance, which marks the download canceled with that reason, and sends the task's final `usage.report`.

## Contract 4: product instance → hosted-download attachments

Every request carries a `DPoP` proof by the instance key and no `Authorization` header. The cloud resolves the instance and its license, requires the license to grant `hosted_download` (otherwise `403` `entitlement-required`), and requires `instanceUrl` to equal the instance's registered URL.

- `POST {service}/attachments` `{ instanceUrl, joinUrl, downloaderId, joinCode? }` creates or refreshes the instance's one attachment, keyed by license and instance, and returns `201` when created or `200` when refreshed, with `{ attachmentId, status, downloaderId, error? }`, where `status` is `pending`, `joined` or `failed`. For Airkino, `joinUrl` is `{instanceUrl}/api/downloaders/joins`. With a `joinCode`, the cloud sends a `join.request` to one of its nodes; without one, the call only confirms the attachment.
- `GET {service}/attachments/{attachmentId}` returns the same body, or `404`.
- `DELETE {service}/attachments/{attachmentId}` detaches it and returns `204`.

## Contract 5: what Airkino uses of the cloud

`CLOUD_URL` is the cloud's origin. Without it the instance registers nowhere and has no hosted download. Keys, proofs and errors follow ADR 0007's shared rules.

### Registration

`POST {CLOUD_URL}/v1/instances`, with a `DPoP` proof by the instance key and no `Authorization`. Body `{ "productLine": "airkino", "instanceUrl", "version" }`. Returns `201` `{ "instanceId" }`, or `200` with the same body when the proof's key is already registered. No license and no certificate are issued.

### License sync

`POST {CLOUD_URL}/v1/license/sync`, with a `DPoP` proof by the instance key and no `Authorization`. Body `{ "instanceUrl", "version" }`, which also updates what the cloud knows of the instance. An unregistered key returns `401`, and the instance registers again. Returns `200`:

```json
{
  "instanceId": "ins_...",
  "license": {
    "id": "lic_...",
    "edition": "plus",
    "status": "active",
    "entitlements": ["hosted_download"],
    "limits": { "hosted_download.bytes_per_month": 107374182400, "hosted_download.concurrent_tasks": 2 },
    "services": [{ "key": "hosted_download", "endpoint": "https://cloud.example/v1/hosted-download" }],
    "refreshAfter": "2026-12-02T12:00:00Z",
    "certificate": "<JWT>"
  }
}
```

`license` is `null` for an instance without one. The `certificate` is a JWT signed by the cloud carrying the license's id, instance, edition, entitlements and limits; it exists only so a product can check its own features offline, and authenticates nothing.

## Hosted download in the instance

The instance registers on first start. On every scheduled run and when an administrator refreshes the license, it syncs and then:

- **While the license grants `hosted_download` and lists its service**, it makes sure one enabled `airkino_cloud` downloader exists and calls `POST {service}/attachments`, adding a fresh one-hour join code whenever the downloader has no bound node key. The downloader is created and removed only by this process; an administrator sees it but cannot add, edit or delete it.
- **When the entitlement is gone**, it disables the downloader, removes its node key and unused join codes, closes its sessions, and fails its unfinished downloads with the reason `entitlement_ended`, so users can retry them on another downloader. The cloud has already stopped serving the attachment; the official node learns of the revocation from the refused session and reports `attachment.revoked`.

## Consequences

- An instance holds one credential for everything paid: its own key. Its license lives in the cloud, bound to that key.
- Hosted download can be sold to another product line without code in Airkino or a new service, as long as that product's hub speaks the downloader task protocol.
- The task protocol is now a public contract between repositories. Moving the downloader out of this repository later changes where it is built, not what it speaks.
