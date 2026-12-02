# ADR 0011: Instances belong to cloud accounts, and cloud services follow the account

- Status: accepted; `CHARTER_URL` and the purchase-page variables replaced by [ADR 0012](0012-charter-origin-is-built-in.md)
- Date: 2026-12-02
- Supersedes: in [ADR 0008](0008-hosted-download-is-a-charter-service.md), the `entitlement-required` rule of Contract 4, the sync response of Contract 5 where it decides hosted download, and "Hosted download in the instance"; in [ADR 0010](0010-editions-and-hosted-download-usage.md), decision 3 (licence codes), the usage report of decision 4, the licence activation call and the licence fields `services[].validUntil`, `balances`, `holder` and `grantedAt`

## Context

Charter is now named Keel; the name lives only in Keel's configuration, so this repository keeps calling the platform Charter in code (`CHARTER_URL`). Keel changed how cloud services are granted ([Keel ADR 0002](https://github.com/saltbo/zpan-cloud/blob/master/docs/adr/0002-cloud-service-allowances.md)). An instance must belong to an account before it can use a cloud service, and the account's allowance for a service adds up a free allowance, the licenses of the account's instances, and paid plans. A license no longer admits or refuses an instance. Keel never built licence codes: a license exists after a purchase or an administrator's grant.

The owner settled how an Airkino site gets each part (2026-12-02):

1. The instance registers itself with its own key, as before.
2. The site's administrator creates an account on Keel and connects the instance to it.
3. The account then holds the free allowance of hosted download.
4. Buying Pro on Keel gives the instance Pro, and its edition may include more hosted download. Hosted download can also be bought on its own, as a plan.

## Decision

1. **An administrator connects the instance to a cloud account by a claim.** Admin › License starts the claim; the instance calls Keel with its key and shows the user code and the approval link Keel returns. The administrator signs in on Keel and approves it. The instance does not poll the claim: its next sync returns the account. While the claim is shown, the page syncs every few seconds so the account appears once approved. Releasing or moving the instance is done on Keel; the next sync shows the change.
2. **Hosted download follows the sync's top-level `services`, not the license.** While `services` lists `hosted_download`, the instance provisions the hosted downloader as ADR 0008 describes; when it is gone, the downloader ends the same way. An unclaimed instance has no services, so it has no hosted download whatever its license says.
3. **The allowance shown is the account's.** The hosted-download card shows the monthly bytes (`hosted_download.bytes_per_month`) and the concurrent tasks (`hosted_download.concurrent_tasks`) from `services[].limits`; a missing limit is unlimited. The instance still meters its own hosted traffic to show what it used, and no longer reports it: Keel counts usage from its nodes, per account.
4. **A refused attachment is a state, not a failed sync.** `403 account-required` and `403 quota-exhausted` from the attachment API are saved with the registration and shown on the hosted-download card; the next sync that attaches clears them. The downloader stays as it is, because Keel aborts the node's tasks itself.
5. **Pro is still the `pro` entitlement of the synced license** (ADR 0010 decision 1). It arrives by a sync once Pro is bought for, or granted to, the instance on Keel. There is no licence code. Admin › License links to `PRO_PURCHASE_URL` and the hosted-download card to `HOSTED_DOWNLOAD_PURCHASE_URL` when they are set, and to Keel's dashboard to manage the connection.

## Contract changes to ADR 0008 Contract 5

All calls carry a `DPoP` proof by the instance key and no `Authorization`, as before.

### Claim

`POST {CHARTER_URL}/v1/instances/claims` with body `{}` returns `201`:

```json
{
  "userCode": "WDJB-MJHT",
  "verificationUri": "https://keel.example/claim",
  "verificationUriComplete": "https://keel.example/claim?code=WDJB-MJHT",
  "expiresIn": 900
}
```

It returns `409 instance-claimed` when the instance already belongs to an account; the instance then syncs to learn which. An unregistered key returns `401`, and the instance registers and retries, as for a sync.

### License sync

The body is `{ "instanceUrl", "version" }`; `usage` is no longer sent. The response gains two fields, and `license` keeps its ADR 0008 shape:

```json
{
  "instanceId": "ins_...",
  "account": { "id": "acc_...", "name": "Saltbo" },
  "services": [
    {
      "key": "hosted_download",
      "endpoint": "https://keel.example/v1/hosted-download",
      "limits": { "hosted_download.bytes_per_month": 107374182400, "hosted_download.concurrent_tasks": 2 }
    }
  ],
  "license": null
}
```

`account` is `null` and `services` is `[]` while the instance is unclaimed.

### Attachments (Contract 4)

`403 entitlement-required` no longer exists. The attachment API answers `403 account-required` when the instance belongs to no account, and `403 quota-exhausted` when the account's allowance is zero or used up for the month.

### Removed

`POST {CHARTER_URL}/v1/license/activations` and the problem types `invalid-license-code` and `license-code-used`.

## Consequences

- Every instance, licensed or not, needs a connected account for hosted download. A Pro instance that is not connected stays Pro, because Pro is the license, not a cloud service.
- The administrator sees one account and one allowance, shared with the account's other instances, in place of a per-instance licence code.
- Airkino's API loses `POST /api/license/activations` and gains `POST /api/license/claims`; `GET /api/license` and `GET /api/edition` carry the account and the services.
