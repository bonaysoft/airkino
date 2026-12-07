import type { LiveEvent } from '@shared/types/platform'
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveEventHandler, patchDownloadProgress } from './live'
import { queryKeys } from './query-keys'

const progress: Extract<LiveEvent, { type: 'download.progress' }> = {
  type: 'download.progress',
  id: 'd1',
  stage: 'downloading',
  downloadedBytes: 500,
  storageUploadedBytes: 0,
  totalBytes: 1_000,
  downloadBps: 2_048,
  storageUploadBps: 0,
}

afterEach(() => vi.useRealTimers())

describe('patchDownloadProgress', () => {
  it('updates every shape that shows the download, and leaves the rest as it was', () => {
    const other = { id: 'd2', downloadedBytes: 1, totalBytes: 2 }
    const data = {
      pages: [{ items: [{ id: 'd1', name: 'Film', downloadedBytes: 0, totalBytes: 1_000, downloadBps: 0 }, other] }],
      availability: { id: 'd1', downloadedBytes: 0, totalBytes: 1_000, progress: 0 },
      request: { id: 'r1', download: { id: 'd1', status: 'running', downloadedBytes: 0, totalBytes: null } },
    }

    const next = patchDownloadProgress(data, progress)

    expect(next.pages[0].items[0]).toEqual({
      id: 'd1',
      name: 'Film',
      downloadedBytes: 500,
      totalBytes: 1_000,
      downloadBps: 2_048,
    })
    expect(next.pages[0].items[1]).toBe(other)
    expect(next.availability.progress).toBe(0.5)
    expect(next.request.download).toEqual({ id: 'd1', status: 'running', downloadedBytes: 500, totalBytes: 1_000 })
    expect(patchDownloadProgress(other, progress)).toBe(other)
  })
})

describe('createLiveEventHandler', () => {
  it('applies pushed progress without a request and reads changed lists again once [spec: downloads/tasks/live-progress, downloads/tasks/live-change-reconciles]', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    const list = vi.fn(async () => ({ items: [{ id: 'd1', downloadedBytes: 0, totalBytes: 1_000 }] }))
    await client.fetchQuery({ queryKey: queryKeys.downloadTasks('all'), queryFn: list })
    const handler = createLiveEventHandler(client)

    handler.handle(progress)
    expect(client.getQueryData(queryKeys.downloadTasks('all'))).toEqual({
      items: [{ id: 'd1', downloadedBytes: 500, totalBytes: 1_000 }],
    })
    expect(list).toHaveBeenCalledTimes(1)

    handler.handle({ type: 'download.changed', id: 'd1' })
    handler.handle({ type: 'download.changed', id: 'd1' })
    expect(client.getQueryState(queryKeys.downloadTasks('all'))?.isInvalidated).toBe(false)
    await vi.advanceTimersByTimeAsync(300)
    expect(client.getQueryState(queryKeys.downloadTasks('all'))?.isInvalidated).toBe(true)
    handler.dispose()
  })
})
