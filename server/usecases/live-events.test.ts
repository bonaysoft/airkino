import type { LiveEvent } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NO_LISTENER_PAUSE_MS,
  PROGRESS_EVENT_INTERVAL_MS,
  resetLiveEventThrottle,
  withLiveDownloads,
} from './live-events'
import type { DownloadRecord, DownloadsRepo, LiveEventsGateway } from './ports'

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
  externalTaskId: null,
  downstreamStatus: null,
  downstreamRevision: null,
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
  legacyDownloadRecordId: null,
  downloaderNodeId: null,
  queueReason: null,
  autoRouted: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  completedAt: null,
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
