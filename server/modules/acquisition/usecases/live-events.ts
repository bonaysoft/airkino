// The live events of downloads and downloaders (`GET /api/live`): the repositories announce
// their changes as they make them, wrapped in the module's wiring around the LiveHub.
import {
  announcing,
  type LiveEventsGateway,
  membersListening,
  publishLive,
  resetLiveListeners,
} from '@server/modules/platform'
import type { LiveDownloadProgress } from '@shared/types/platform'
import type { DownloadersRepo, DownloadRecord, DownloadsRepo } from '../ports'

/** A download's progress goes out at most this often; a node reports every two seconds. */
export const PROGRESS_EVENT_INTERVAL_MS = 5_000

const PROGRESS_FIELDS = [
  'stage',
  'downloadedBytes',
  'storageUploadedBytes',
  'totalBytes',
  'downloadBps',
  'storageUploadBps',
] as const satisfies ReadonlyArray<keyof LiveDownloadProgress>
const PROGRESS_PATCH_FIELDS: ReadonlySet<string> = new Set<string>([...PROGRESS_FIELDS, 'status'])

/** When progress was last sent, per download, kept per isolate like the platform's listening state. */
const progressSentAt = new Map<string, number>()

/** Forgets what was sent and whether anyone listens; tests start from nothing. */
export function resetLiveEventThrottle() {
  progressSentAt.clear()
  resetLiveListeners()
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
  const changed = (id: string) => publishLive(live, { type: 'download.changed', id }, 'members', Date.now())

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
      if (!membersListening(now)) return
      if (now - (progressSentAt.get(updated.id) ?? 0) < PROGRESS_EVENT_INTERVAL_MS) return
      progressSentAt.set(updated.id, now)
      await publishLive(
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
      await publishLive(live, { type: 'downloader.changed', id }, 'admins', Date.now())
    },
  )
}
