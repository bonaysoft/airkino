import { COMMUNITY_LIMITS, EDITION_LIMITS, type EditionSummary, type EditionUsageItem } from '@shared/editions'

/** An edition as `/api/edition` returns it, Community with nothing counted unless `used` says so. */
export function editionSummary(
  input: {
    edition?: EditionSummary['edition']
    used?: Partial<Record<EditionUsageItem['limit'], number>>
  } & Partial<Omit<EditionSummary, 'edition' | 'usage'>> = {},
): EditionSummary {
  const { edition = 'community', used = {}, ...rest } = input
  return {
    edition,
    usage: EDITION_LIMITS.map((limit) => ({
      limit,
      used: used[limit] ?? 0,
      max: edition === 'pro' ? null : COMMUNITY_LIMITS[limit],
      names: Array.from({ length: used[limit] ?? 0 }, (_, index) => `${limit} ${index + 1}`),
    })),
    account: null,
    manageUrl: 'https://cloud.test/instances',
    proPurchaseUrl: 'https://cloud.test/billing',
    hostedPurchaseUrl: 'https://cloud.test/billing',
    license: null,
    hostedDownload: {
      period: '2026-12',
      resetsAt: '2027-01-01T00:00:00.000Z',
      downloadedBytes: 0,
      uploadedBytes: 0,
      usedBytes: 0,
      available: false,
      allowanceBytes: null,
      concurrentTasks: null,
      refusal: null,
      failure: null,
    },
    ...rest,
  }
}
