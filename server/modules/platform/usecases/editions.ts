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

/** What the edition rules read: the license last synced from the cloud. */
export interface EditionDeps {
  siteSettings: SiteSettings
}

/**
 * What counts against each of Community's limits, by name, one per counted item. Each limit counts
 * a module's own things, so the edition summary, which shows them all, is composed in views.
 */
export type EditionCounts = Record<EditionLimit, string[]>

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

/**
 * Whether the license last synced from the cloud is Pro. Pro is perpetual, so a synced Pro
 * license keeps counting while the cloud is unreachable or no longer configured.
 */
export async function isPro(deps: Pick<EditionDeps, 'siteSettings'>): Promise<boolean> {
  const registration = await deps.siteSettings.get('cloud_registration')
  return isProLicense(registration?.license)
}

/**
 * Refuses adding one more item past Community's limit (ADR 0010). The module that owns what the
 * limit counts passes its own count, read only on Community, since Pro has no limits.
 */
export async function assertWithinLimit(
  deps: Pick<EditionDeps, 'siteSettings'>,
  limit: EditionLimit,
  count: () => Promise<number>,
): Promise<void> {
  if (await isPro(deps)) return
  if ((await count()) >= COMMUNITY_LIMITS[limit]) throw new ProRequiredError({ kind: 'limit', limit })
}

/** Refuses a Pro feature on Community. */
export async function assertProFeature(deps: Pick<EditionDeps, 'siteSettings'>, feature: ProFeature): Promise<void> {
  if (!(await isPro(deps))) throw new ProRequiredError({ kind: 'feature', feature })
}

/**
 * The edition, its usage against Community's limits, the account, the license and hosted-download
 * usage. `counts` and `metered` are the other modules', which views reads and passes in.
 */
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
          }
        : null,
    hostedDownload: await getHostedDownloadUsage(deps, metered, now),
  }
}

/**
 * This month's hosted-download traffic against the allowance the account may use (ADR 0011).
 * Acquisition meters the traffic, so the caller passes this month's record, or null when none is kept.
 */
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
