import type { HostedFailure, HostedRefusal } from './types/platform'

/**
 * Airkino's two editions (docs/redesign/information-architecture.md, Editions; ADR 0010, ADR 0011).
 * Community is free with scale limits; Pro, bought in the cloud and synced from it, lifts them and
 * adds a few features. Existing items always keep working: a limit only refuses adding one more.
 */

/** The entitlement a cloud license carries for Airkino Pro. */
export const PRO_ENTITLEMENT = 'pro'

/** The key of the cloud's Pro edition of Airkino, which names the page that sells it. */
export const PRO_EDITION = 'pro'

/** What Community counts, each against a fixed limit. */
export const EDITION_LIMITS = [
  'storages',
  'downloadNodes',
  'members',
  'indexers',
  'notificationChannels',
  'listLinks',
] as const
export type EditionLimit = (typeof EDITION_LIMITS)[number]

/** Community's limits; Pro has none. Members include the administrator. */
export const COMMUNITY_LIMITS: Record<EditionLimit, number> = {
  storages: 1,
  downloadNodes: 1,
  members: 5,
  indexers: 1,
  notificationChannels: 1,
  listLinks: 1,
}

/** What only Pro does. */
export const PRO_FEATURES = [
  'weeklyQuotas',
  'autoUpgrade',
  'multipleVersions',
  'machineTranslatedSubtitles',
  'emailInvites',
] as const
export type ProFeature = (typeof PRO_FEATURES)[number]

/** What a limit or a Pro feature refused, as the `pro-required` problem names it. */
export type ProRequirement = { kind: 'limit'; limit: EditionLimit } | { kind: 'feature'; feature: ProFeature }

/** The problem type an action refused for Community answers with (HTTP 403). */
export const PRO_REQUIRED_PROBLEM = 'pro-required'

export interface EditionUsageItem {
  limit: EditionLimit
  used: number
  /** Community's limit; null on Pro. */
  max: number | null
  /** What is counted, for the Licence page: names of storages, nodes, members and so on. */
  names: string[]
}

/** Hosted download as this instance meters it and as its account may use it (ADR 0010, ADR 0011). */
export interface HostedDownloadUsage {
  /** The metered month, `YYYY-MM` (UTC). */
  period: string
  /** When the monthly allowance next resets: the first day of the next month (UTC). */
  resetsAt: string
  downloadedBytes: number
  uploadedBytes: number
  /** Downloaded plus uploaded: every GB is downloaded and then uploaded, so it counts twice. */
  usedBytes: number
  /** Whether the instance's account may use hosted download. */
  available: boolean
  /** The account's monthly allowance, shared by its instances; null when unlimited or unavailable. */
  allowanceBytes: number | null
  /** How many hosted tasks the account's instances may run at once; null when unlimited or unavailable. */
  concurrentTasks: number | null
  /** Why the cloud last refused to attach the hosted node; null once it attaches. */
  refusal: HostedRefusal | null
  /** Why provisioning the hosted node last failed, other than a refusal; null once it attaches. */
  failure: HostedFailure | null
}

/** The edition this instance runs, with its usage against Community's limits (any administrator). */
export interface EditionSummary {
  edition: 'community' | 'pro'
  usage: EditionUsageItem[]
  /** The cloud account the instance belongs to; null while it is not connected. */
  account: { id: string; name: string } | null
  /** Where the account holder manages their instances in the cloud; null until a sync names it. */
  manageUrl: string | null
  /** Where to buy Pro for this instance in the cloud; null until a sync names it. */
  proPurchaseUrl: string | null
  /** Where to buy hosted download in the cloud; null until a sync names it. */
  hostedPurchaseUrl: string | null
  /** The license's details, on Pro. */
  license: {
    id: string
    edition: string
    syncedAt: string | null
  } | null
  hostedDownload: HostedDownloadUsage
}

/** Whether a license with these entitlements and status is Pro. */
export function isProLicense(license: { status: string; entitlements: string[] } | null | undefined): boolean {
  return Boolean(license && license.status === 'active' && license.entitlements.includes(PRO_ENTITLEMENT))
}

/** The UTC month a timestamp falls in, `YYYY-MM`. */
export function usagePeriod(now: number): string {
  return new Date(now).toISOString().slice(0, 7)
}

/** The start of the UTC month after the one `now` falls in. */
export function nextPeriodStart(now: number): string {
  const date = new Date(now)
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString()
}
