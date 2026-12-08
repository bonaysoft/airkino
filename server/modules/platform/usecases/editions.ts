import {
  COMMUNITY_LIMITS,
  EDITION_LIMITS,
  type EditionLimit,
  type EditionSummary,
  type EditionUsageItem,
  type HostedDownloadUsage,
  isProLicense,
  nextPeriodStart,
  PRO_EDITION,
  type ProFeature,
  type ProRequirement,
  usagePeriod,
} from '@shared/editions'
import { HOSTED_DOWNLOAD_SERVICE } from '@shared/types/platform'
import type { HostedUsageRecord, SiteSettings } from '../ports'

export interface EditionDeps {
  siteSettings: SiteSettings
}

export type EditionCounts = Record<EditionLimit, string[]>

export class ProRequiredError extends Error {
  constructor(readonly requirement: ProRequirement) {
    super(
      requirement.kind === 'limit'
        ? `Community allows ${COMMUNITY_LIMITS[requirement.limit]} of ${requirement.limit}; Pro allows more.`
        : `${requirement.feature} needs Airtrove Pro.`,
    )
    this.name = 'ProRequiredError'
  }
}

export async function isPro(deps: Pick<EditionDeps, 'siteSettings'>): Promise<boolean> {
  const registration = await deps.siteSettings.get('cloud_registration')
  return isProLicense(registration?.license)
}

export async function assertWithinLimit(
  deps: Pick<EditionDeps, 'siteSettings'>,
  limit: EditionLimit,
  count: () => Promise<number>,
): Promise<void> {
  if (await isPro(deps)) return
  if ((await count()) >= COMMUNITY_LIMITS[limit]) throw new ProRequiredError({ kind: 'limit', limit })
}

export async function assertProFeature(deps: Pick<EditionDeps, 'siteSettings'>, feature: ProFeature): Promise<void> {
  if (!(await isPro(deps))) throw new ProRequiredError({ kind: 'feature', feature })
}

export async function getEditionSummary(
  deps: EditionDeps,
  counts: EditionCounts,
  metered: HostedUsageRecord | null,
  now = Date.now(),
): Promise<EditionSummary> {
  const registration = await deps.siteSettings.get('cloud_registration')
  const license = registration?.license ?? null
  const pro = isProLicense(license)
  const items: EditionUsageItem[] = []
  for (const limit of EDITION_LIMITS) {
    const names = counts[limit]
    items.push({ limit, used: names.length, names, max: pro ? null : COMMUNITY_LIMITS[limit] })
  }
  return {
    edition: pro ? 'pro' : 'community',
    usage: items,
    account: registration?.account ? { id: registration.account.id, name: registration.account.name } : null,
    manageUrl: registration?.links?.manage ?? null,
    proPurchaseUrl: registration?.links?.editions[PRO_EDITION] ?? null,
    hostedPurchaseUrl: registration?.links?.services[HOSTED_DOWNLOAD_SERVICE] ?? null,
    license:
      pro && license
        ? {
            id: license.id,
            edition: license.edition,
            syncedAt: registration?.syncedAt ? new Date(registration.syncedAt).toISOString() : null,
            certificateImageSha256: license.certificateImage?.sha256 ?? null,
          }
        : null,
    hostedDownload: await getHostedDownloadUsage(deps, metered, now),
  }
}

export async function getHostedDownloadUsage(
  deps: EditionDeps,
  record: HostedUsageRecord | null,
  now = Date.now(),
): Promise<HostedDownloadUsage> {
  const period = usagePeriod(now)
  const metered = record ?? { period, downloadedBytes: 0, uploadedBytes: 0 }
  const registration = await deps.siteSettings.get('cloud_registration')
  const service = registration?.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  return {
    period,
    resetsAt: nextPeriodStart(now),
    downloadedBytes: metered.downloadedBytes,
    uploadedBytes: metered.uploadedBytes,
    usedBytes: metered.downloadedBytes + metered.uploadedBytes,
    available: Boolean(service),
    allowanceBytes: service?.limits['hosted_download.bytes_per_month'] ?? null,
    concurrentTasks: service?.limits['hosted_download.concurrent_tasks'] ?? null,
    refusal: registration?.hostedRefusal ?? null,
    failure: registration?.hostedFailure?.reason ?? null,
  }
}
