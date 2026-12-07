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

1. **The cloud's hosted-download service runs the official nodes** and serves the node channel and the attachment API. Its base URL is the `endpoint` the cloud names for `hosted_download`. Airkino knows only the cloud's origin ([ADR 0012](0012-cloud-origin-is-built-in.md)). [rule: airkino/hosted-download-is-the-clouds]
2. **Airkino talks to the cloud directly, and an anonymous instance has no license.** Airkino registers its instance key with the cloud on first start and syncs periodically. Registration creates only the instance. A license, with its certificate, exists only after a purchase or a manual grant by a cloud administrator. A purchased license is bound to the instance. [rule: airkino/hosted-download-is-the-clouds]
3. **The instance key is the only credential.** Every Airkino call to the cloud, attachments included, carries a `DPoP` proof by the instance key and no `Authorization` header; the cloud finds the instance by the proof key's thumbprint. There is no token exchange and no service access token. The cloud meters usage and enforces limits itself. [rule: airkino/cloud-calls-carry-instance-proof]
4. **The downloader task protocol is the hosted-download service's public contract.** The join endpoint, the node session, the task frames, the manifest and the direct-upload API carry nothing specific to Airkino. A product that wants hosted download hosts a `DownloaderHub` that speaks them. They change only compatibly. The downloader's code stays in this repository for now. [rule: airkino/task-protocol-is-product-neutral]
5. **Task data never passes through the cloud.** A node exchanges task frames, manifests and stream pieces only with the product instance, and file bytes only with that instance's storage through presigned uploads. The cloud sees join requests, byte counts and abort decisions. [rule: airkino/task-data-stays-with-instance]
6. **Airkino is tested against a test double of the cloud.** No mock of the cloud exists elsewhere; the cloud serves these endpoints itself. [rule: airkino/cloud-origin-is-built-in]

The node channel, the attachment API, registration and the license sync are defined by `downloader/internal/cloud/`, `server/modules/platform/gateways/cloud.ts` and the cloud's own repository. How the instance provisions the hosted downloader is [ADR 0011](0011-instances-belong-to-cloud-accounts.md)'s.

## Consequences

- An instance holds one credential for everything paid: its own key. Its license lives in the cloud, bound to that key.
- Hosted download can be sold to another product line without code in Airkino or a new service, as long as that product's hub speaks the downloader task protocol.
- The task protocol is now a public contract between repositories. Moving the downloader out of this repository later changes where it is built, not what it speaks.
