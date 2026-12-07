# ADR 0007: Download nodes join instances, and hosted download is licensed through the cloud

- Status: accepted; partly superseded by [ADR 0008](0008-hosted-download-is-a-cloud-service.md) (hosted download is a cloud service: Contracts 3, 4 and 5 are replaced, an anonymous instance has no license, the instance key is its only credential, and `airkino-cloud` has no part in hosted download); its `CLOUD_URL` replaced by the built-in origin in [ADR 0012](0012-cloud-origin-is-built-in.md); decisions 1 and 5 amended by [ADR 0014](0014-two-layer-download-scheduling.md) (hosted tasks are started by the cloud and claimed by nodes; limits are enforced by the cloud's queue)
- Date: 2026-12-01
- Supersedes: in [ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md), Contract 2 (the `zme_cloud` downloader and quota/plan ownership), Contract 3's session credential (`AGENT_TOKEN`) and its claim that the cloud terminates the session itself, and Contract 4 (metering by the cloud's control plane); in [ADR 0003](0003-instance-wide-storages-and-downloaders.md) and [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md), the agent token an administrator issues for a downloader

## Context

The downloader authenticated with a bearer `AGENT_TOKEN` that one instance issued for one downloader. That ties a process to a single instance and makes the credential a shared secret that anyone who reads the container's environment can replay. ADR 0002 then planned a second path for hosting: a `zme_cloud` downloader kind whose cloud control plane would schedule tasks, own quotas and plans, and terminate the same WebSocket protocol itself.

The product now needs one downloader binary for three cases: a node a user runs, a node we run for a paying instance, and later nodes run by the community. Billing and licensing move to a separate platform, the cloud, shared by several product lines. The official hosting service is `airkino-cloud` (repository `bonaysoft/airkino-cloud`). The cloud is not built in this phase: `airkino-cloud` serves a mock of the cloud endpoints below, so Airkino integrates against the final contract and only `CLOUD_URL` changes later.

## Decision

1. **A download node has one mode.** It always dials out to an instance's `DownloaderHub` and speaks the task protocol of ADRs 0002, 0004 and 0005 (`task.assign`, progress, manifest, `stream.want`, direct uploads with task-scoped upload tokens). Whether a node is self-hosted or official is configuration, not code. [rule: airkino/node-dials-out] [rule: airkino/one-downloader-binary]
2. **A node is identified by its own Ed25519 key**, generated on first start and kept in its state directory. Its id is the key's JWK thumbprint (RFC 7638). An instance stores the node's public key, never a secret it issued. [rule: airkino/nodes-prove-their-own-key]
3. **A node joins an instance with a one-time join code** the instance generates. The join binds the node's key to one downloader of that instance. One node process holds any number of such attachments, one downloader per instance. [rule: airkino/nodes-prove-their-own-key]
4. **Every request in which a party proves its key is a DPoP proof** (RFC 9449 §4): node to instance, node to the cloud, and instance to the cloud. This reuses Airkino's DPoP proof validator and its replay store. [rule: airkino/nodes-prove-their-own-key] [rule: airkino/cloud-calls-carry-instance-proof]

The fifth decision, hosted download as a license entitlement served by `airkino-cloud` with a short-lived service token, was replaced by [ADR 0008](0008-hosted-download-is-a-cloud-service.md), [ADR 0011](0011-instances-belong-to-cloud-accounts.md) and [ADR 0014](0014-two-layer-download-scheduling.md).

6. **Task data never passes through the hosting service.** A node exchanges task frames, manifests and stream pieces only with the instance, and file bytes only with the instance's storage through presigned uploads. The hosting service sees join requests, byte counts and abort decisions. [rule: airkino/task-data-stays-with-instance]

The join codes, the join and session calls, the node's settings and the migration from agent tokens are defined by `downloader/` and the OpenAPI document. The contracts with `airkino-cloud` and the cloud were replaced by ADR 0008.

## Consequences

- Nothing secret is issued to a node or stored for it, so a leaked environment no longer grants a session.
- One node can serve a household's several instances, and the official fleet runs the same image as everyone else.
- Airkino holds no quota, plan or billing state. Limits change in the cloud and reach `airkino-cloud` at the next token.
- Agents released before this change keep working for one release and migrate themselves when updated. A node that loses `STATE_DIR` must be joined again.
- The node protocol is shared with the cloud's hosted-download service and changes only compatibly ([ADR 0008](0008-hosted-download-is-a-cloud-service.md)).
