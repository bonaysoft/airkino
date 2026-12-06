// Fetching a request got as one release: a film, an album, a book.
import type { SearchPlan } from '@server/modules/acquisition'
import type { FulfilmentOutcome, FulfilmentRun } from './kind'

/** Download states in which a download is still on its way. */
export const ACTIVE_DOWNLOAD: ReadonlySet<string> = new Set([
  'queued',
  'submitting',
  'submitted',
  'submissionUnknown',
  'running',
])

/**
 * Leaves the request alone while its download runs, or for the rules' interval after one
 * completed without the library holding the work (its files may still be filing); otherwise
 * searches the plans and starts the release found.
 */
export async function fetchOnce(run: FulfilmentRun, plans: () => Promise<SearchPlan[]>): Promise<FulfilmentOutcome> {
  const { request, now, interval } = run
  const [newest] = await run.downloads()
  const keep = { fulfilment: request.fulfilment, fulfilmentMessage: request.fulfilmentMessage }
  if (newest && ACTIVE_DOWNLOAD.has(newest.status)) {
    // Its completion looks at the request again.
    await run.note({ ...keep, lastSearchedAt: request.lastSearchedAt, nextSearchAt: null })
    return { kind: 'skipped' }
  }
  const completedAt = newest?.status === 'completed' && newest.completedAt ? Date.parse(newest.completedAt) : null
  if (completedAt !== null && now - completedAt < interval) {
    await run.note({ ...keep, lastSearchedAt: request.lastSearchedAt, nextSearchAt: completedAt + interval })
    return { kind: 'skipped' }
  }
  return run.take(await run.find(await plans()))
}
