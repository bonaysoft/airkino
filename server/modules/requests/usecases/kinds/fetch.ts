import type { SearchPlan } from '@server/modules/acquisition'
import type { FulfilmentOutcome, FulfilmentRun } from './kind'

export const ACTIVE_DOWNLOAD: ReadonlySet<string> = new Set([
  'queued',
  'submitting',
  'submitted',
  'submissionUnknown',
  'running',
])

export async function fetchOnce(run: FulfilmentRun, plans: () => Promise<SearchPlan[]>): Promise<FulfilmentOutcome> {
  const { request, now, interval } = run
  const [newest] = await run.downloads()
  const keep = { fulfilment: request.fulfilment, fulfilmentMessage: request.fulfilmentMessage }
  if (newest && ACTIVE_DOWNLOAD.has(newest.status)) {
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
