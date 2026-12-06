// The live events sent to open pages (`GET /api/live`), which show downloads, requests, storage
// scans and downloaders from several modules (ADR 0025, decision 9). A change that a module tells
// by an event is announced by a subscriber of it; a change no event tells yet is announced by
// wrapping the repository that makes it, which `composition.ts` does with the LiveHub.
import type { DownloadersRepo, DownloadRecord, DownloadsRepo } from '@server/modules/acquisition'
import type { Job, JobsRepo, LiveAudience, LiveEventsGateway } from '@server/modules/platform'
import type { RequestsRepo } from '@server/modules/requests'
import type { LiveDownloadProgress, LiveEvent } from '@shared/types'

/** A download's progress goes out at most this often; a node reports every two seconds. */
export const PROGRESS_EVENT_INTERVAL_MS = 5_000
/** After a publish finds no browser connected, progress is not sent for this long. */
export const NO_LISTENER_PAUSE_MS = 30_000

const PROGRESS_FIELDS = [
  'stage',
  'downloadedBytes',
  'storageUploadedBytes',
  'totalBytes',
  'downloadBps',
  'storageUploadBps',
] as const satisfies ReadonlyArray<keyof LiveDownloadProgress>
const PROGRESS_PATCH_FIELDS: ReadonlySet<string> = new Set<string>([...PROGRESS_FIELDS, 'status'])

/**
 * When progress was last sent, per download, and until when nobody listens. Kept per isolate,
 * so the reports of one node, which all reach the same DownloaderHub, are thinned together.
 */
const progressSentAt = new Map<string, number>()
let quietUntil = 0

/** Forgets what was sent; tests start from nothing. */
export function resetLiveEventThrottle() {
  progressSentAt.clear()
  quietUntil = 0
}

/** Publishes an event and never fails the write that caused it. */
async function publish(live: LiveEventsGateway, event: LiveEvent, audience: LiveAudience, now: number) {
  try {
    const { listeners } = await live.publish(event, audience)
    if (audience === 'members') quietUntil = listeners === 0 ? now + NO_LISTENER_PAUSE_MS : 0
  } catch (error) {
    console.warn(JSON.stringify({ event: 'live.publish.failed', type: event.type, error: String(error) }))
  }
}

/**
 * Wraps the repository so the listed methods announce themselves after they ran, with the
 * event `announce` makes from their arguments and result, or none when it returns null.
 */
function announcing<R extends object, K extends keyof R>(
  repo: R,
  methods: readonly K[],
  announce: (method: K, args: unknown[], result: unknown) => Promise<void>,
): R {
  const wrapped = { ...repo }
  for (const method of methods) {
    const original = repo[method] as (...args: unknown[]) => Promise<unknown>
    wrapped[method] = (async (...args: unknown[]) => {
      const result = await original.apply(repo, args)
      await announce(method, args, result)
      return result
    }) as R[K]
  }
  return wrapped
}

/**
 * Downloads that announce what changed: a report that moves only a running download's
 * progress sends its new numbers, at most every five seconds, and only while someone listens;
 * any other change says which download changed. Every member hears it, because a title's
 * availability shows downloads whoever started them.
 */
export function withLiveDownloads(repo: DownloadsRepo, live: LiveEventsGateway | undefined): DownloadsRepo {
  if (!live) return repo
  /** The last state of each download this repository read or wrote. */
  const seen = new Map<string, Pick<DownloadRecord, 'status'>>()
  const remember = (record: DownloadRecord | null) => {
    if (record) seen.set(record.id, { status: record.status })
    return record
  }
  const changed = (id: string) => publish(live, { type: 'download.changed', id }, 'members', Date.now())

  const reads = {
    get: async (userId: string, id: string) => remember(await repo.get(userId, id)),
    findById: async (id: string) => remember(await repo.findById(id)),
    getAssigned: async (downloaderId: string, id: string) => remember(await repo.getAssigned(downloaderId, id)),
  }
  const announced = announcing(
    repo,
    ['create', 'update', 'delete', 'failUnfinished'] as const,
    async (method, args, result) => {
      if (method === 'create') {
        if (result) await changed((args[0] as DownloadRecord).id)
        return
      }
      if (method === 'delete') {
        if (result) await changed(args[1] as string)
        return
      }
      if (method === 'failUnfinished') {
        for (const record of result as DownloadRecord[]) await changed(record.id)
        return
      }
      const updated = result as DownloadRecord | null
      if (!updated) return
      const before = seen.get(updated.id)
      remember(updated)
      const patch = args[3] as Partial<DownloadRecord>
      const progressOnly =
        before?.status === updated.status && Object.keys(patch).every((key) => PROGRESS_PATCH_FIELDS.has(key))
      if (!progressOnly) {
        progressSentAt.delete(updated.id)
        await changed(updated.id)
        return
      }
      const now = Date.now()
      if (now < quietUntil) return
      if (now - (progressSentAt.get(updated.id) ?? 0) < PROGRESS_EVENT_INTERVAL_MS) return
      progressSentAt.set(updated.id, now)
      await publish(
        live,
        {
          type: 'download.progress',
          id: updated.id,
          stage: updated.stage,
          downloadedBytes: updated.downloadedBytes,
          storageUploadedBytes: updated.storageUploadedBytes,
          totalBytes: updated.totalBytes,
          downloadBps: updated.downloadBps,
          storageUploadBps: updated.storageUploadBps,
        },
        'members',
        now,
      )
    },
  )
  return { ...announced, ...reads }
}

/** Tells every member a request changed: `request.withdrawn`'s subscriber. */
export async function announceRequestChanged(deps: { liveEvents?: LiveEventsGateway }): Promise<void> {
  if (deps.liveEvents) await publish(deps.liveEvents, { type: 'request.changed' }, 'members', Date.now())
}

/**
 * Requests that tell every member when one changed. A withdrawal is told by `request.withdrawn`,
 * whose subscriber announces it (`announceRequestChanged`).
 */
export function withLiveRequests(repo: RequestsRepo, live: LiveEventsGateway | undefined): RequestsRepo {
  if (!live) return repo
  return announcing(
    repo,
    ['create', 'transition', 'setFulfilment', 'adoptForSubscription'] as const,
    async (_method, _args, result) => {
      if (result === null || result === false || (Array.isArray(result) && result.length === 0)) return
      await publish(live, { type: 'request.changed' }, 'members', Date.now())
    },
  )
}

/** Jobs that tell administrators when a storage scan was queued or moved on. */
export function withLiveJobs(repo: JobsRepo, live: LiveEventsGateway | undefined): JobsRepo {
  if (!live) return repo
  return announcing(repo, ['insert', 'claim', 'requeue', 'finish'] as const, async (method, args, result) => {
    const job = (method === 'insert' ? result && args[0] : result) as Job | null | false
    if (job && job.kind === 'storage_scan') {
      await publish(live, { type: 'storage-scan.changed', id: job.id }, 'admins', Date.now())
    }
  })
}

/** Downloaders that tell administrators when one, or one of its nodes, changed. */
export function withLiveDownloaders(repo: DownloadersRepo, live: LiveEventsGateway | undefined): DownloadersRepo {
  if (!live) return repo
  return announcing(
    repo,
    [
      'create',
      'update',
      'delete',
      'setHealth',
      'recordNodePresence',
      'bindNode',
      'exchangeAgentToken',
      'provisionHosted',
      'revokeHosted',
    ] as const,
    async (method, args, result) => {
      if (!result && method !== 'recordNodePresence') return
      const id =
        result && typeof result === 'object' && 'id' in result
          ? (result as { id: string }).id
          : method === 'bindNode'
            ? (args[0] as { downloaderId: string }).downloaderId
            : (args[0] as string)
      await publish(live, { type: 'downloader.changed', id }, 'admins', Date.now())
    },
  )
}
