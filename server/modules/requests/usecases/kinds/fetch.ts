import type { DownloadRecord, SearchPlan } from '@server/modules/acquisition'
import type { FulfilmentOutcome, FulfilmentRun } from './kind'

export const ACTIVE_DOWNLOAD: ReadonlySet<string> = new Set([
  'queued',
  'submitting',
  'submitted',
  'submissionUnknown',
  'running',
])

export async function waitingForFiling(run: FulfilmentRun, newest: DownloadRecord | undefined): Promise<boolean> {
  const { request, now, interval } = run
  const completedAt = newest?.status === 'completed' && newest.completedAt ? Date.parse(newest.completedAt) : null
  if (completedAt === null || now - completedAt >= interval) return false
  await run.note({
    fulfilment: request.fulfilment,
    fulfilmentMessage: request.fulfilmentMessage,
    lastSearchedAt: request.lastSearchedAt,
    nextSearchAt: completedAt + interval,
  })
  return true
}

export async function fetchOnce(run: FulfilmentRun, plans: () => Promise<SearchPlan[]>): Promise<FulfilmentOutcome> {
  const { request } = run
  const [newest] = await run.downloads()
  if (newest && ACTIVE_DOWNLOAD.has(newest.status)) {
    await run.note({
      fulfilment: request.fulfilment,
      fulfilmentMessage: request.fulfilmentMessage,
      lastSearchedAt: request.lastSearchedAt,
      nextSearchAt: null,
    })
    return { kind: 'skipped' }
  }
  if (await waitingForFiling(run, newest)) return { kind: 'skipped' }
  return run.take(await run.find(await plans()))
}
