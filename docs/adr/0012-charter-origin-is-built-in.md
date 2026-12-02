# ADR 0012: Charter's origin is built in

- Status: accepted
- Date: 2026-12-02
- Supersedes: `CHARTER_URL` in [ADR 0008](0008-hosted-download-is-a-charter-service.md) and [ADR 0011](0011-instances-belong-to-cloud-accounts.md); `PRO_PURCHASE_URL` and `HOSTED_DOWNLOAD_PURCHASE_URL` in [ADR 0010](0010-editions-and-hosted-download-usage.md) and ADR 0011 decision 5

## Context

Every Airkino instance talks to the same Charter (Keel), served at `https://cloud.tftt.cc`. Configuring its origin and its purchase pages per deployment let an instance run with no Charter at all, which then had no account, no Pro and no hosted download, and kept a "not set up" state in the API and the admin pages. The owner decided on 2026-12-02 to drop the three variables and define the address in code.

## Decision

1. **The Charter origin is a constant**, `https://cloud.tftt.cc`, in the Charter gateway, as AirMeta's origin is ([ADR 0006](0006-metadata-sources-through-airmeta.md)). `CHARTER_ORIGIN` stands a test double in for it in tests and the local e2e stack; deployments never set it.
2. **Charter's dashboard pages derive from the origin.** The instance's account is managed at `/instances`; Pro and hosted-download plans are bought at `/billing`.
3. **Licensing is always on.** Every instance registers with Charter at its first sync or claim. There is no unconfigured state: `GET /api/license` loses `configured`, `GET /api/edition` loses `licensing` and always carries `manageUrl`, `proPurchaseUrl` and `hostedPurchaseUrl`, and `POST /api/license/claims` no longer answers `503 licensing-unavailable`. An unreachable Charter fails the sync and is retried at the next one, as before.

## Consequences

- Moving Charter to another address is a code change and a release.
- A local development instance registers with the production Charter, as it reads the production AirMeta; the e2e stack stands both in.
