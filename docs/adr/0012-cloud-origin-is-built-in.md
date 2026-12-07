# ADR 0012: The cloud's origin is built in

- Status: accepted
- Date: 2026-12-02
- Supersedes: `CLOUD_URL` in [ADR 0008](0008-hosted-download-is-a-cloud-service.md) and [ADR 0011](0011-instances-belong-to-cloud-accounts.md); `PRO_PURCHASE_URL` and `HOSTED_DOWNLOAD_PURCHASE_URL` in [ADR 0010](0010-editions-and-hosted-download-usage.md) and ADR 0011 decision 5

## Context

Every Airkino instance talks to the same cloud, served at `https://cloud.tftt.cc`. Configuring its origin and its purchase pages per deployment let an instance run with no cloud at all, which then had no account, no Pro and no hosted download, and kept a "not set up" state in the API and the admin pages. The owner decided on 2026-12-02 to drop the three variables and define the address in code.

## Decision

1. **The cloud origin is a constant**, `https://cloud.tftt.cc`, in the cloud gateway, as AirMeta's origin is ([ADR 0006](0006-metadata-sources-through-airmeta.md)). `CLOUD_ORIGIN` stands a test double in for it in tests and the local e2e stack; deployments never set it. [rule: airkino/cloud-origin-is-built-in]
2. **The cloud's dashboard pages derive from the origin.** The instance's account is managed at `/instances`; Pro and hosted-download plans are bought at `/billing`. [rule: airkino/licensing-is-always-on]
3. **Licensing is always on.** Every instance registers with the cloud at its first sync or claim. There is no unconfigured state: the license answer has no `configured` flag, the edition answer has no `licensing` flag and always carries the management and purchase links, and a claim is never refused as `licensing-unavailable`. An unreachable cloud fails the sync and is retried at the next one, as before. [rule: airkino/licensing-is-always-on]

## Consequences

- Moving the cloud to another address is a code change and a release.
- A local development instance registers with the production cloud, as it reads the production AirMeta; the e2e stack stands both in.
