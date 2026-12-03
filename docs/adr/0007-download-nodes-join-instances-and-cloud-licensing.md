# ADR 0007: Download nodes join instances, and hosted download is licensed through the cloud

- Status: accepted; partly superseded by [ADR 0008](0008-hosted-download-is-a-cloud-service.md) (hosted download is a cloud service: Contracts 3, 4 and 5 are replaced, an anonymous instance has no license, the instance key is its only credential, and `airkino-cloud` has no part in hosted download); its `CLOUD_URL` replaced by the built-in origin in [ADR 0012](0012-cloud-origin-is-built-in.md); decisions 1 and 5 amended by [ADR 0014](0014-two-layer-download-scheduling.md) (hosted tasks are started by the cloud and claimed by nodes; limits are enforced by the cloud's queue)
- Date: 2026-12-01
- Supersedes: in [ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md), Contract 2 (the `zme_cloud` downloader and quota/plan ownership), Contract 3's session credential (`AGENT_TOKEN`) and its claim that the cloud terminates the session itself, and Contract 4 (metering by the cloud's control plane); in [ADR 0003](0003-instance-wide-storages-and-downloaders.md) and [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md), the agent token an administrator issues for a downloader

## Context

The downloader authenticated with a bearer `AGENT_TOKEN` that one instance issued for one downloader. That ties a process to a single instance and makes the credential a shared secret that anyone who reads the container's environment can replay. ADR 0002 then planned a second path for hosting: a `zme_cloud` downloader kind whose cloud control plane would schedule tasks, own quotas and plans, and terminate the same WebSocket protocol itself.

The product now needs one downloader binary for three cases: a node a user runs, a node we run for a paying instance, and later nodes run by the community. Billing and licensing move to a separate platform, the cloud, shared by several product lines. The official hosting service is `airkino-cloud` (repository `bonaysoft/airkino-cloud`). The cloud is not built in this phase: `airkino-cloud` serves a mock of the cloud endpoints below, so Airkino integrates against the final contract and only `CLOUD_URL` changes later.

## Decision

1. **A download node has one mode.** It always dials out to an instance's `DownloaderHub` and speaks the task protocol of ADRs 0002, 0004 and 0005 (`task.assign`, progress, manifest, `stream.want`, direct uploads with task-scoped upload tokens). Whether a node is self-hosted or official is configuration, not code.
2. **A node is identified by its own Ed25519 key**, generated on first start and kept in its state directory. Its id is the key's JWK thumbprint (RFC 7638). An instance stores the node's public key, never a secret it issued.
3. **A node joins an instance with a one-time join code** the instance generates. The join binds the node's key to one downloader of that instance. One node process holds any number of such attachments, one downloader per instance.
4. **Every request in which a party proves its key is a DPoP proof** (RFC 9449 §4): node to instance, node to `airkino-cloud`, and instance to the cloud. This reuses Airkino's DPoP proof validator and its replay store.
5. **Hosted download is a cloud entitlement.** An instance registers with the cloud anonymously, syncs its license, and, while the license grants `hosted_download`, creates an `airkino_cloud` downloader and asks `airkino-cloud` to attach an official node to it. The official node joins like any other node. Quota and limits come from the cloud's license, carried in a short-lived service token; `airkino-cloud` meters usage and enforces the limits by telling its node to abort a task.
6. **Task data never passes through `airkino-cloud`.** A node exchanges task frames, manifests and stream pieces only with the instance, and file bytes only with the instance's storage through presigned uploads. `airkino-cloud` sees join requests, byte counts and abort decisions.

```mermaid
flowchart LR
  Admin["Administrator"] -->|Add downloader| Inst["Airkino instance"]
  Inst -->|register, sync, token exchange| Platform["The cloud (mocked by airkino-cloud)"]
  Inst -->|POST /v1/attachments| Cloud["airkino-cloud"]
  Cloud -->|join.request, task.abort| Node["airkino-downloader"]
  Node -->|usage.report| Cloud
  Node -->|POST /api/downloaders/joins, WSS session| Inst
  Node -->|presigned PUT| Storage["User storage"]
```

## Shared rules

- **Keys.** Ed25519, as a JWK `{ "kty": "OKP", "crv": "Ed25519", "x": "<base64url>" }`. JWS algorithm `EdDSA`. A key's id is its RFC 7638 thumbprint (base64url SHA-256).
- **DPoP proof.** A JWT with header `{ typ: "dpop+jwt", alg: "EdDSA", jwk }` and claims `jti` (unique), `htm` (HTTP method), `htu` (request URL without query or fragment; for a WebSocket upgrade, the URL with `ws`/`wss` written as `http`/`https`), `iat`. When it accompanies a token in `Authorization: DPoP <token>`, it also carries `ath` (base64url SHA-256 of the token). The receiver accepts `iat` within 60 seconds of its clock and rejects a `jti` seen in the last 5 minutes for the same key.
- **Errors** are `application/problem+json` (RFC 9457), as in the rest of Airkino's API.

## Contract 1: joining an instance

### Join codes

An administrator adds an `airkino_agent` downloader, then asks for a join code:

`POST /api/downloaders/{downloaderId}/join-codes` (administrator) returns `201`:

```json
{ "joinCode": "akj_<43 base64url chars>", "instanceUrl": "https://airkino.example", "expiresAt": "2026-12-02T10:00:00Z" }
```

- A code is valid once, for 24 hours. Issuing a new code invalidates the downloader's unused ones. The instance keeps only the code's hash.
- The `airkino_cloud` downloader's codes are issued by the instance itself, valid for 1 hour.
- The administrator copies `<instanceUrl>#<joinCode>`, the **join token**, into the node (Contract 2).

### Join

`POST /api/downloaders/joins`, with a `DPoP` header proving the node key, and no `Authorization`:

```json
{ "joinCode": "akj_...", "nodePublicKey": { "kty": "OKP", "crv": "Ed25519", "x": "..." }, "nodeName": "nas", "agentVersion": "0.3.0", "platform": "linux/amd64" }
```

- `nodePublicKey` must equal the proof's `jwk`; otherwise `401` `invalid-node-proof`.
- `201` returns `{ "downloaderId", "sessionUrl": "wss://airkino.example/api/downloaders/{id}/session", "nodeKeyThumbprint" }`.
- The instance stores the key on the downloader and consumes the code. A downloader has at most one node key: a join with a new code replaces the previous key and closes that key's live sessions.
- An unknown, used or expired code returns `401` `invalid-join-code`. A disabled downloader returns `403` `downloader-disabled`.

### Session

`GET /api/downloaders/{downloaderId}/session` with `Upgrade: websocket` and a `DPoP` proof. The proof's key must be the key bound to that downloader and the downloader must be enabled; otherwise `401` `invalid-node-proof`. Frames are unchanged from ADR 0002 and its successors. Disabling a downloader, deleting it, or replacing its key closes its open sessions.

The administrator's downloader view shows `node: { keyThumbprint, nodeName, joinedAt, agentVersion } | null` and whether it still runs on a legacy token.

### Migration from agent tokens

Agents in the field hold `UPSTREAM_URL` and `AGENT_TOKEN`. The upgrade keeps them working and moves them to keys without a manual step:

- For one release, the session endpoint still accepts `Authorization: Bearer <AGENT_TOKEN>` for a downloader that has a token hash and no node key, and logs a deprecation warning. The administrator's view marks such a downloader as needing an agent update.
- The join endpoint also accepts `downloaderId` and `agentToken` in place of `joinCode`. A valid token binds the proof's key to that downloader and deletes the token hash, so the token stops working everywhere.
- A new node started with `UPSTREAM_URL` and `AGENT_TOKEN` and no saved attachment for that downloader makes this exchange once and from then on uses its key.
- Issuing agent tokens (`POST /api/downloaders/{id}/tokens`) is removed. The bearer session path is removed in the release after.

## Contract 2: the node

| Setting | Meaning |
| --- | --- |
| `STATE_DIR` (default `/data/state`) | Holds `node.key` (PKCS#8 PEM) and `attachments.json`. Losing it means joining again with new codes. |
| `AIRKINO_JOIN` | One or more join tokens, separated by commas. Each is joined once; a token whose instance already has an attachment is skipped. |
| `CLOUD_URL`, `NODE_TOKEN` | Both set: the node keeps a channel to `airkino-cloud` (Contract 3). Neither: no channel and no metering. |
| `UPSTREAM_URL`, `AGENT_TOKEN`, `DOWNLOADER_ID` | Read only to migrate a legacy agent. |

- `airkino-downloader join <instance-url> <join-code>` joins and saves the attachment. A running node picks up a saved attachment without a restart.
- An attachment is `{ instanceUrl, downloaderId, sessionUrl, joinedAt, source: "manual" | "cloud" | "legacy", attachmentId? }`. The node keeps one session per attachment, reconnecting with backoff, and drops an attachment whose session is refused with `401` or `403` (reporting it to the cloud when it came from there).
- Tasks are keyed by attachment and download id, with a working directory per attachment, so two instances never share a task or a file.

## Contract 3: the node ↔ airkino-cloud channel

`GET {CLOUD_URL}/v1/nodes/session` with `Upgrade: websocket`, `Authorization: Bearer <NODE_TOKEN>` and a `DPoP` proof by the node key (no `ath`). `airkino-cloud` binds the first key that presents a token and refuses any other key for it. Text frame `ping` is answered with `pong`. Frames are JSON objects with a `type`.

Node to cloud:

- `node.hello` `{ nodeKeyThumbprint, agentVersion, platform, attachments: [{ attachmentId, instanceUrl, downloaderId }] }`, first after connecting. Only attachments that came from the cloud are listed.
- `join.result` `{ requestId, attachmentId, ok: true, downloaderId }` or `{ requestId, attachmentId, ok: false, error }`.
- `attachment.revoked` `{ attachmentId, status }`, when the instance refused the attachment's session with `status` 401 or 403.
- `usage.report` `{ attachmentId, downloadId, downloadedBytes, uploadedBytes, totalBytes?, final }`, every 15 seconds for each task of a cloud attachment that moved bytes, and once with `final: true` when the task ends. Counters are cumulative for the task, so a repeated report is harmless. `downloadedBytes` counts bytes received from the swarm or HTTP source; `uploadedBytes` counts bytes sent to storage and to the stream buffer.

Cloud to node:

- `cloud.welcome` `{ nodeId, serverTime }`.
- `join.request` `{ requestId, attachmentId, instanceUrl, joinCode }`. The node joins (Contract 1), saves the attachment with `source: "cloud"`, and answers `join.result`.
- `detach.request` `{ attachmentId }`. The node cancels the attachment's tasks, without telling the instance, and forgets it.
- `task.abort` `{ attachmentId, downloadId, reason }`, with `reason` such as `quota_exceeded`. The node stops the task, cleans its files and open uploads, sends `task.abort` `{ downloadId, reason }` to that instance, which marks the download canceled with that reason, and sends the task's final `usage.report`.

## Contract 4: Airkino → airkino-cloud attachments

The service's base URL is the `endpoint` of the `hosted_download` service in the license (Contract 5). Every request carries `Authorization: Bearer <service token>` for that service. `airkino-cloud` verifies the token offline against the cloud's JWKS, requires `hosted_download` in its `entitlements`, and requires `instanceUrl` to equal its `instance_url` claim.

- `POST /v1/attachments` `{ instanceUrl, downloaderId, joinCode? }` creates or refreshes the instance's one attachment, keyed by the token's license and instance, and returns `201` when created or `200` when refreshed, with `{ attachmentId, status, downloaderId, error? }`, where `status` is `pending`, `joined` or `failed`. With a `joinCode`, the cloud sends a `join.request` to one of its nodes; without one, it only refreshes the limits it holds from the token.
- `GET /v1/attachments/{attachmentId}` returns the same body, or `404`.
- `DELETE /v1/attachments/{attachmentId}` detaches it and returns `204`.

## Contract 5: The cloud, as Airkino consumes it

Configured by `CLOUD_URL` (an origin). Without it, the instance does not register and has no hosted download. The issuer of every cloud token is `CLOUD_URL`.

### Instance identity and registration

The instance generates an Ed25519 key when it first needs one and stores it in D1, encrypted with `CONNECTOR_CREDENTIALS_SECRET`.

`POST {CLOUD_URL}/v1/instances`, with a `DPoP` proof and no `Authorization`:

```json
{ "productLine": "airkino", "instanceUrl": "https://airkino.example", "version": "1.4.0" }
```

`201` (or `200` when the proof's key is already registered, returning the same instance):

```json
{ "instanceId": "ins_...", "certificate": "<JWT>", "license": { "...": "as in License below" } }
```

No account is involved. The **license certificate** is a JWT signed by the cloud (`typ: "license+jwt"`, `alg: "EdDSA"`, `kid`) with claims `iss`, `sub` (instance id), `iat`, `exp` (30 days), `license_id`, `product_line`, `instance_url`, `tier` (`community` for an anonymous instance), and `cnf: { jkt }`, the instance key's thumbprint (RFC 7800).

### License sync

`POST {CLOUD_URL}/v1/license/sync` with `Authorization: DPoP <certificate>` and a `DPoP` proof (with `ath`) by the key in `cnf.jkt`. Body `{ instanceUrl, version }`. Returns `200` `{ certificate, license }`, where `certificate` is a fresh one. An expired certificate returns `401`, and the instance registers again, which returns the same instance.

```json
{
  "id": "lic_...",
  "tier": "community",
  "status": "active",
  "entitlements": ["hosted_download"],
  "limits": { "hosted_download.bytes_per_month": 107374182400, "hosted_download.concurrent_tasks": 2 },
  "services": [{ "key": "hosted_download", "endpoint": "https://cloud.airkino.example", "audience": "https://cloud.airkino.example" }],
  "refreshAfter": "2026-12-01T12:00:00Z"
}
```

### Service token (RFC 8693 token exchange)

`POST {CLOUD_URL}/v1/oauth/token`, `application/x-www-form-urlencoded`, with a `DPoP` proof by the instance key (no `ath`):

```
grant_type=urn:ietf:params:oauth:grant-type:token-exchange
subject_token=<license certificate>
subject_token_type=urn:ietf:params:oauth:token-type:jwt
audience=<service audience from the license>
requested_token_type=urn:ietf:params:oauth:token-type:access_token
```

`200` `{ access_token, issued_token_type: "urn:ietf:params:oauth:token-type:access_token", token_type: "Bearer", expires_in }`. Errors follow RFC 6749 §5.2; an audience the license does not grant is `invalid_target`.

The access token is a JWT (`typ: "at+jwt"`, `alg: "EdDSA"`, `kid`, RFC 9068) with `iss`, `sub` (instance id), `aud` (the audience), `iat`, `exp` (at most 15 minutes), `jti`, `license_id`, `product_line`, `instance_url`, `entitlements`, and `limits`. It is a plain bearer token, so a service needs nothing but the JWKS to check it.

`GET {CLOUD_URL}/.well-known/jwks.json` serves the cloud's public signing keys, which services cache.

### Designed for, not built in this phase

Claiming an anonymous instance to an account (a device-authorization style flow that moves the same instance and key under an account and upgrades its license) and checkout links (`POST /v1/checkout-links` returning a URL for an entitlement) extend this contract without changing the calls above.

## Hosted download in the instance

On every scheduled run and when an administrator refreshes the license, the instance syncs and then:

- **While the license grants `hosted_download` and lists its service**, it makes sure one enabled `airkino_cloud` downloader exists, exchanges a service token, and calls `POST /v1/attachments`, adding a fresh join code whenever the downloader has no bound node key. The downloader is created and removed only by this process; an administrator sees it but cannot add, edit or delete it.
- **When the entitlement is gone**, it disables the downloader, removes its node key and unused join codes, closes its sessions, and fails its unfinished downloads with the reason `entitlement_ended`, so users can retry them on another downloader. It does not call `airkino-cloud`, which no longer accepts its token; the official node learns of the revocation from the refused session and reports `attachment.revoked`.

## Consequences

- Nothing secret is issued to a node or stored for it, so a leaked environment no longer grants a session.
- One node can serve a household's several instances, and the official fleet runs the same image as everyone else.
- Airkino holds no quota, plan or billing state. Limits change in the cloud and reach `airkino-cloud` at the next token.
- Agents released before this change keep working for one release and migrate themselves when updated. A node that loses `STATE_DIR` must be joined again.
- These five contracts are shared with `airkino-cloud` and the future cloud, and change only compatibly once either is deployed.
