import type { DownloadersRepo, DownloadRecord, DownloadsRepo } from '@server/modules/acquisition'
import type { LiveEventsGateway } from '@server/modules/platform'
import { createMemoryJobsRepo, enqueueJob } from '@server/modules/platform'
import type { RequestsRepo } from '@server/modules/requests'
import type { LiveEvent } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  announceRequestChanged,
  NO_LISTENER_PAUSE_MS,
  PROGRESS_EVENT_INTERVAL_MS,
  resetLiveEventThrottle,
  withLiveDownloaders,
  withLiveDownloads,
  withLiveJobs,
  withLiveRequests,
} from './live-events'

const base: DownloadRecord = {
  id: 'download-1',
  userId: 'user-1',
  idempotencyKey: 'key',
  requestHash: 'hash',
  resourceRef: 'ref',
  resourceKind: 'release',
  resourceKey: 'tmdb:movie:1',
  downloaderId: 'downloader-1',
  storageId: null,
  infoHash: null,
  spec: { sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:abc', title: 'Movie' },
  status: 'running',
  stage: 'downloading',
  downloadedBytes: 0,
  storageUploadedBytes: 0,
  totalBytes: 1_000,
  downloadBps: 0,
  storageUploadBps: 0,
  resultObjectId: null,
  resultName: null,
  resultTargetFolder: null,
  error: null,
  suspensionCreatedAt: null,
  cancellationCreatedAt: null,
  downloaderNodeId: null,
  queueReason: null,
  isAutoRouted: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  completedAt: null,
  requestId: null,
  forUserId: null,
  indexerId: null,
}

let stored: DownloadRecord
let published: LiveEvent[]
let listeners: number
let live: LiveEventsGateway

function repo(): DownloadsRepo {
  const inner = {
    getAssigned: async () => stored,
    update: async (_userId: string, _id: string, _at: string, patch: Partial<DownloadRecord>) => {
      stored = { ...stored, ...patch }
      return stored
    },
  } as unknown as DownloadsRepo
  return withLiveDownloads(inner, live)
}

/** What the DownloaderHub does with one node frame: read the download, then write it. */
async function report(patch: Partial<DownloadRecord>) {
  const downloads = repo()
  const current = await downloads.getAssigned('downloader-1', 'download-1')
  await downloads.update('user-1', 'download-1', current?.updatedAt ?? '', patch)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-04T00:00:00.000Z'))
  resetLiveEventThrottle()
  stored = base
  published = []
  listeners = 1
  live = {
    publish: vi.fn(async (event: LiveEvent) => {
      published.push(event)
      return { listeners }
    }),
  }
})

afterEach(() => vi.useRealTimers())

describe('withLiveDownloads [spec: downloads/live-progress-push]', () => {
  it('sends a running download’s progress at most every five seconds', async () => {
    await report({ status: 'running', downloadedBytes: 100, downloadBps: 50 })
    vi.advanceTimersByTime(2_000)
    await report({ status: 'running', downloadedBytes: 200, downloadBps: 50 })
    vi.advanceTimersByTime(PROGRESS_EVENT_INTERVAL_MS)
    await report({ status: 'running', downloadedBytes: 300, downloadBps: 60 })

    expect(published).toEqual([
      expect.objectContaining({ type: 'download.progress', id: 'download-1', downloadedBytes: 100 }),
      expect.objectContaining({ type: 'download.progress', id: 'download-1', downloadedBytes: 300, downloadBps: 60 }),
    ])
  })

  it('says a download changed when its state moves, however soon', async () => {
    await report({ status: 'running', downloadedBytes: 100 })
    await report({ status: 'completed', downloadedBytes: 1_000, downloadBps: 0 })

    expect(published.map((event) => event.type)).toEqual(['download.progress', 'download.changed'])
  })

  it('stops sending progress for a while once nobody listens, but still sends changes', async () => {
    listeners = 0
    await report({ status: 'running', downloadedBytes: 100 })
    vi.advanceTimersByTime(PROGRESS_EVENT_INTERVAL_MS)
    await report({ status: 'running', downloadedBytes: 200 })
    await report({ status: 'paused', downloadBps: 0 })
    vi.advanceTimersByTime(NO_LISTENER_PAUSE_MS)
    await report({ status: 'paused', downloadedBytes: 250 })

    expect(published.map((event) => event.type)).toEqual(['download.progress', 'download.changed', 'download.progress'])
  })

  it('never fails the write when publishing fails', async () => {
    live.publish = vi.fn(async () => {
      throw new Error('hub down')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(report({ status: 'completed' })).resolves.toBeUndefined()
    expect(stored.status).toBe('completed')
  })
})

describe('withLiveDownloads, writes other than a node report', () => {
  it('says which download was created, deleted or failed with its downloader, and remembers what it read', async () => {
    const inner = {
      create: async () => true,
      delete: async () => true,
      failUnfinished: async () => [{ ...base, id: 'download-2' }],
      get: async () => base,
      findById: async () => base,
      update: async (_userId: string, _id: string, _at: string, patch: Partial<DownloadRecord>) => ({
        ...base,
        ...patch,
      }),
    } as unknown as DownloadsRepo
    const downloads = withLiveDownloads(inner, live)

    await downloads.create(base)
    await downloads.delete('user-1', 'download-1', base.updatedAt)
    await downloads.failUnfinished('downloader-1', 'gone', base.updatedAt)
    await downloads.get('user-1', 'download-1')
    await downloads.update('user-1', 'download-1', base.updatedAt, { downloadedBytes: 10 })
    await downloads.findById('download-1')
    await downloads.update('user-1', 'download-1', base.updatedAt, { error: 'x' })

    expect(published.map((event) => [event.type, 'id' in event ? event.id : null])).toEqual([
      ['download.changed', 'download-1'],
      ['download.changed', 'download-1'],
      ['download.changed', 'download-2'],
      ['download.progress', 'download-1'],
      ['download.changed', 'download-1'],
    ])
  })

  it('says nothing for a write that did not happen, and wraps nothing without a LiveHub', async () => {
    const inner = {
      create: async () => false,
      delete: async () => false,
      update: async () => null,
    } as unknown as DownloadsRepo
    const downloads = withLiveDownloads(inner, live)

    await downloads.create(base)
    await downloads.delete('user-1', 'download-1', base.updatedAt)
    await downloads.update('user-1', 'download-1', base.updatedAt, { status: 'completed' })

    expect(published).toEqual([])
    expect(withLiveDownloads(inner, undefined)).toBe(inner)
  })
})

describe('withLiveRequests, withLiveJobs and withLiveDownloaders', () => {
  it('tell members a request changed only when a write took effect', async () => {
    const inner = {
      create: async () => ({ id: 'r1' }),
      setFulfilment: async () => undefined,
      transition: async () => false,
    } as unknown as RequestsRepo
    const requests = withLiveRequests(inner, live)

    await requests.create({} as never)
    await requests.setFulfilment('r1', {} as never, 0)
    await requests.transition('r1', 'approved', { status: 'completed' }, 0)

    expect(published).toEqual([{ type: 'request.changed' }, { type: 'request.changed' }])
    expect(withLiveRequests(inner, undefined)).toBe(inner)
  })

  it('tell members a request changed when one was withdrawn, through its event', async () => {
    await announceRequestChanged({ liveEvents: live })
    await announceRequestChanged({})
    expect(published).toEqual([{ type: 'request.changed' }])
  })

  it('tell administrators which scan or downloader changed', async () => {
    const jobsRepo = withLiveJobs(createMemoryJobsRepo(), live)
    const { job: scan } = await enqueueJob({ jobsRepo }, { kind: 'storage_scan', payload: {} }, 0)
    await jobsRepo.claim(scan.id, 'worker', 1, 60_000)
    // A write that did not happen, and a job that is no scan, say nothing.
    await jobsRepo.finish(scan.id, 'someone-else', { status: 'succeeded', result: null, error: null, now: 2 })
    await enqueueJob({ jobsRepo }, { kind: 'background_task', payload: {} }, 0)
    await jobsRepo.finish(scan.id, 'worker', { status: 'succeeded', result: null, error: null, now: 2 })
    const downloaders = withLiveDownloaders(
      {
        update: async () => ({ id: 'd1' }),
        delete: async () => true,
        bindNode: async () => null,
        recordNodePresence: async () => undefined,
      } as unknown as DownloadersRepo,
      live,
    )
    await downloaders.update('d1', {} as never, '')
    await downloaders.delete('d2', '')
    await downloaders.bindNode({ downloaderId: 'd3' } as never)
    await downloaders.recordNodePresence('d4', {} as never)

    expect(vi.mocked(live.publish).mock.calls).toEqual([
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
      [{ type: 'downloader.changed', id: 'd1' }, 'admins'],
      [{ type: 'downloader.changed', id: 'd2' }, 'admins'],
      [{ type: 'downloader.changed', id: 'd4' }, 'admins'],
    ])
    const inner = createMemoryJobsRepo()
    expect(withLiveJobs(inner, undefined)).toBe(inner)
    expect(withLiveDownloaders({} as DownloadersRepo, undefined)).toEqual({})
  })
})
