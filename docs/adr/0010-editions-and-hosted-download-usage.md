# ADR 0010: Editions, licence codes and hosted-download usage

- Status: accepted; decisions 3 and 4 and the contract additions superseded in part by [ADR 0011](0011-instances-belong-to-cloud-accounts.md); the purchase-page variables replaced by the cloud's pages in [ADR 0012](0012-cloud-origin-is-built-in.md)
- Date: 2026-12-02
- Extends: [ADR 0008](0008-hosted-download-is-a-cloud-service.md) Contract 5, with additive fields and one call

## Context

Airkino has two editions ([information architecture](../redesign/information-architecture.md), Editions and Hosted download). Community is free with scale limits; Pro is a one-time licence that lifts them without a redeploy. Hosted download is sold separately by usage, and Pro includes a year of it. Traffic is metered per instance from the first day and reported with the licence sync.

ADR 0008 lets an instance register and sync, but gives no way to bind a purchased licence to an instance, no figures for a traffic allowance that is partly used, and no channel for the instance's own usage.

## Decision

1. **Pro is an entitlement.** An instance is Pro while its synced licence is `active` and its `entitlements` include `pro`. The cloud's Airkino Pro edition lists `pro` among its features. No licence, or a licence that grants only `hosted_download`, is Community. Pro is perpetual, so the last synced Pro licence keeps counting while the cloud is unreachable or no longer configured.
2. **Community's limits live in Airkino** (`shared/editions.ts`), not in the licence, because they define the free product rather than a sale. A limit refuses adding one more item; what exists keeps working and can be changed. The API answers such an action with `403` and the problem type `pro-required`, carrying `limit` and `max`, or `feature` for a Pro-only feature. Pro-only features that run on their own, automatic upgrades and machine-translated subtitles, also stop running when the licence is no longer Pro.
3. **A licence code binds a licence to the instance.** The administrator enters the code; the instance calls the cloud, saves the returned licence and provisions or ends hosted download exactly as after a sync. It keeps the code only masked, for display.
4. **The instance meters hosted traffic itself.** For downloads on the hosted downloader, it adds the growth of each progress report's received bytes and bytes stored to the current UTC month. Downloaded and uploaded bytes both count, since every GB crosses the hosted node twice. It reports the month with every sync and activation. The cloud remains the authority that enforces the allowance (ADR 0008 decision 3); the instance's figure is what it shows and reports.

## Contract additions to ADR 0008 Contract 5

All additions are optional on both sides, so the cloud and Airkino can deploy in either order.

### Licence activation

`POST {CLOUD_URL}/v1/license/activations`, with a `DPoP` proof by the instance key and no `Authorization`. Body `{ "licenseCode", "instanceUrl", "version", "usage"? }`. Returns `200` with the same body as the licence sync. Errors:

- `401` for an unregistered key; the instance registers and retries, as for a sync.
- `404` `invalid-license-code` for a code the cloud does not know.
- `409` `license-code-used` for a code bound to another instance.

Activating a code already bound to the same instance returns its licence again.

### Usage report

The licence sync and activation bodies carry `usage`:

```json
{ "hostedDownload": { "period": "2026-12", "downloadedBytes": 107374182400, "uploadedBytes": 92341796864 } }
```

Counters are cumulative for the UTC month, so a repeated report is harmless.

### Licence fields

The synced `license` may carry:

| Field | Meaning |
| --- | --- |
| `services[].validUntil` | When a service included for a time ends, such as Pro's year of hosted download |
| `balances["hosted_download.pack_bytes"]` | Prepaid traffic packs left, which do not expire |
| `holder` | Whom the licence was sold or granted to |
| `grantedAt` | When it was bought or granted |

The monthly allowance is the existing limit `hosted_download.bytes_per_month`.

## Consequences

- Entering a code unlocks Pro and any hosted download it includes at once, with no redeploy.
- The cloud must serve the activation call and the optional fields; until it does, an instance can only become Pro through a licence granted to it in the cloud and picked up by a sync.
- Purchase pages are not part of this contract: the instance links to `PRO_PURCHASE_URL` and `HOSTED_DOWNLOAD_PURCHASE_URL` when they are set, and otherwise offers only the code.
