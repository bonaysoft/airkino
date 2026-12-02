import {
  COMMUNITY_LIMITS,
  EDITION_LIMITS,
  type EditionLimit,
  type EditionSummary,
  type EditionUsageItem,
  type HostedDownloadUsage,
  isProLicense,
  nextPeriodStart,
  type ProFeature,
  type ProRequirement,
  usagePeriod,
} from '@shared/editions'
import { BUILTIN_KNABEN_INDEXER_ID, HOSTED_DOWNLOAD_ENTITLEMENT, HOSTED_DOWNLOADER_KIND } from '@shared/types'
import type { Deps } from './deps'

/** An action Community does not allow: one more item past a limit, or a Pro feature. */
export class ProRequiredError extends Error {
  constructor(readonly requirement: ProRequirement) {
    super(
      requirement.kind === 'limit'
        ? `Community allows ${COMMUNITY_LIMITS[requirement.limit]} of ${requirement.limit}; Pro allows more.`
        : `${requirement.feature} needs Airkino Pro.`,
    )
    this.name = 'ProRequiredError'
  }
}

/** Where to buy Pro or hosted-download traffic, from configuration. */
export interface PurchaseLinks {
  proPurchaseUrl?: string
  hostedPurchaseUrl?: string
}

/**
 * Whether the license last synced from Charter is Pro. Pro is perpetual, so a synced Pro
 * license keeps counting while Charter is unreachable or no longer configured.
 */
export async function isPro(deps: Deps): Promise<boolean> {
  const registration = await deps.instanceRegistrationsRepo.get()
  return isProLicense(registration?.license)
}

/** Refuses adding one more item past Community's limit (ADR 0010). Pro has no limits. */
export async function assertWithinLimit(deps: Deps, limit: EditionLimit): Promise<void> {
  if (await isPro(deps)) return
  const { used } = await countLimit(deps, limit)
  if (used >= COMMUNITY_LIMITS[limit]) throw new ProRequiredError({ kind: 'limit', limit })
}

/** Refuses a Pro feature on Community. */
export async function assertProFeature(deps: Deps, feature: ProFeature): Promise<void> {
  if (!(await isPro(deps))) throw new ProRequiredError({ kind: 'feature', feature })
}

/** The edition, its usage against Community's limits, the license and hosted-download usage. */
export async function getEditionSummary(
  deps: Deps,
  links: PurchaseLinks = {},
  now = Date.now(),
): Promise<EditionSummary> {
  const registration = await deps.instanceRegistrationsRepo.get()
  const license = registration?.license ?? null
  const pro = isProLicense(license)
  const usage: EditionUsageItem[] = []
  for (const limit of EDITION_LIMITS) {
    const counted = await countLimit(deps, limit)
    usage.push({ limit, ...counted, max: pro ? null : COMMUNITY_LIMITS[limit] })
  }
  return {
    edition: pro ? 'pro' : 'community',
    usage,
    licensing: Boolean(deps.licensing),
    proPurchaseUrl: links.proPurchaseUrl ?? null,
    hostedPurchaseUrl: links.hostedPurchaseUrl ?? null,
    license:
      pro && license
        ? {
            id: license.id,
            holder: license.holder ?? null,
            grantedAt:
              license.grantedAt ??
              (registration?.activatedAt ? new Date(registration.activatedAt).toISOString() : null),
            codeHint: registration?.licenseCodeHint ?? null,
            syncedAt: registration?.syncedAt ? new Date(registration.syncedAt).toISOString() : null,
          }
        : null,
    hostedDownload: await getHostedDownloadUsage(deps, now),
  }
}

/** This month's metered hosted-download traffic against what the license grants. */
export async function getHostedDownloadUsage(deps: Deps, now = Date.now()): Promise<HostedDownloadUsage> {
  const period = usagePeriod(now)
  const metered = (await deps.hostedUsageRepo?.get(period)) ?? { period, downloadedBytes: 0, uploadedBytes: 0 }
  const license = (await deps.instanceRegistrationsRepo.get())?.license ?? null
  const service = license?.services.find((item) => item.key === HOSTED_DOWNLOAD_ENTITLEMENT)
  const granted = Boolean(license?.entitlements.includes(HOSTED_DOWNLOAD_ENTITLEMENT))
  return {
    period,
    resetsAt: nextPeriodStart(now),
    downloadedBytes: metered.downloadedBytes,
    uploadedBytes: metered.uploadedBytes,
    usedBytes: metered.downloadedBytes + metered.uploadedBytes,
    allowanceBytes: granted ? (license?.limits['hosted_download.bytes_per_month'] ?? null) : null,
    packBytes: license?.balances?.['hosted_download.pack_bytes'] ?? null,
    includedUntil: service?.validUntil ?? null,
  }
}

/**
 * Meters the traffic a progress report moved on the hosted downloader: the growth of the
 * download's received and stored bytes since its last report, added to this month (UTC).
 */
export async function meterHostedTraffic(
  deps: Deps,
  input: {
    downloaderId: string
    previous: { downloadedBytes: number; storageUploadedBytes: number }
    next: { downloadedBytes: number; storageUploadedBytes: number }
  },
  now = Date.now(),
): Promise<void> {
  if (!deps.hostedUsageRepo) return
  const downloadedBytes = Math.max(0, input.next.downloadedBytes - input.previous.downloadedBytes)
  const uploadedBytes = Math.max(0, input.next.storageUploadedBytes - input.previous.storageUploadedBytes)
  if (downloadedBytes === 0 && uploadedBytes === 0) return
  const downloader = await deps.downloadersRepo.get(input.downloaderId)
  if (downloader?.kind !== HOSTED_DOWNLOADER_KIND) return
  await deps.hostedUsageRepo.add(usagePeriod(now), { downloadedBytes, uploadedBytes, now })
}

async function countLimit(deps: Deps, limit: EditionLimit): Promise<{ used: number; names: string[] }> {
  const names = await countedNames(deps, limit)
  return { used: names.length, names }
}

async function countedNames(deps: Deps, limit: EditionLimit): Promise<string[]> {
  switch (limit) {
    case 'storages': {
      if (!deps.storagesRepo) return []
      const { items } = await deps.storagesRepo.list({ page: 1, pageSize: 100 })
      return items.map((item) => item.name)
    }
    case 'downloadNodes':
      return (await deps.downloadersRepo.list())
        .filter((item) => item.kind !== HOSTED_DOWNLOADER_KIND)
        .map((item) => item.node?.nodeName || item.description || item.kind)
    case 'members':
      return deps.membersRepo ? (await deps.membersRepo.list()).map((member) => member.name || member.email) : []
    case 'indexers':
      return (await deps.indexersRepo.list())
        .filter((item) => item.id !== BUILTIN_KNABEN_INDEXER_ID)
        .map((item) => item.description || item.kind)
    case 'notificationChannels':
      return deps.notificationsRepo ? (await deps.notificationsRepo.listChannels()).map((item) => item.label) : []
    case 'listLinks':
      return (await deps.importListsRepo.listAll()).map((item) => item.title)
  }
}
