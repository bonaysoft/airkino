/**
 * Airkino's two editions (docs/redesign/information-architecture.md, Editions; ADR 0010).
 * Community is free with scale limits; Pro, synced from Charter, lifts them and adds a few
 * features. Existing items always keep working: a limit only refuses adding one more.
 */

/** The entitlement a Charter license carries for Airkino Pro. */
export const PRO_ENTITLEMENT = 'pro'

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

/** Community's limits; Pro has none. Members include the administrator; indexers exclude the built-in Knaben. */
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

/** Hosted download as this instance meters it and as its license grants it (ADR 0010). */
export interface HostedDownloadUsage {
  /** The metered month, `YYYY-MM` (UTC). */
  period: string
  /** When the monthly allowance next resets: the first day of the next month (UTC). */
  resetsAt: string
  downloadedBytes: number
  uploadedBytes: number
  /** Downloaded plus uploaded: every GB is downloaded and then uploaded, so it counts twice. */
  usedBytes: number
  /** The license's monthly allowance; null without one. */
  allowanceBytes: number | null
  /** Prepaid traffic packs left, when Charter reports them. */
  packBytes: number | null
  /** When the hosted download included with the license ends, when Charter reports it. */
  includedUntil: string | null
}

/** The edition this instance runs, with its usage against Community's limits (any administrator). */
export interface EditionSummary {
  edition: 'community' | 'pro'
  usage: EditionUsageItem[]
  /** Whether Charter is configured, so a licence code can be entered at all. */
  licensing: boolean
  /** Where to buy Pro, when configured. */
  proPurchaseUrl: string | null
  /** Where to buy hosted-download traffic, when configured. */
  hostedPurchaseUrl: string | null
  /** The license's details, on Pro. */
  license: {
    id: string
    holder: string | null
    grantedAt: string | null
    /** The licence code this instance activated, masked but for its last characters. */
    codeHint: string | null
    syncedAt: string | null
  } | null
  hostedDownload: HostedDownloadUsage
}

/** Whether a license with these entitlements and status is Pro. */
export function isProLicense(license: { status: string; entitlements: string[] } | null | undefined): boolean {
  return Boolean(license && license.status === 'active' && license.entitlements.includes(PRO_ENTITLEMENT))
}

/** Masks a licence code but for its last four characters, keeping its first group: `AK-PRO-••••-7Q2M`. */
export function maskLicenseCode(code: string): string {
  const trimmed = code.trim()
  const tail = trimmed.slice(-4)
  const head = trimmed.match(/^([A-Za-z]+-[A-Za-z]+-)/u)?.[1] ?? ''
  return `${head}••••-${tail}`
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
