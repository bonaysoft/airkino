import { MetadataBusyError } from '@server/kernel/errors'
import { metadataCooldownGate, noteMetadataBusy } from '@server/modules/metadata'
import { createEvents, createMemorySiteSettings, on } from '@server/modules/platform'
import { createMemoryJobQueue, createMemoryJobsRepo, createMemoryLeases } from '@server/modules/platform/testing'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { downloadArchived } from './download-events'
import { refileUnfiledUploads } from './unfiled-uploads'

const NOW = Date.now()

function upload(uploadId: string) {
  return {
    uploadId,
    downloadId: `download-${uploadId}`,
    mediaKey: 'tmdb:movie:550',
    releaseTitle: 'Fight.Club.1999.1080p',
    infoHash: null,
    storageId: 'storage-1',
    objectKey: `library/${uploadId}.mkv`,
    fileName: `${uploadId}.mkv`,
    contentType: 'video/x-matroska',
    sizeBytes: 1,
    fileIdx: 0,
    category: null,
  }
}

function setup(unfiled = [upload('a'), upload('b')]) {
  const published: unknown[] = []
  const deferFiling = vi.fn(async () => undefined)
  const leases = createMemoryLeases()
  const siteSettings = createMemorySiteSettings()
  const deps = {
    siteSettings,
    leases,
    events: { publish: async (event: unknown) => void published.push(event) },
    downloadUploadsRepo: { listUnfiled: vi.fn(async () => unfiled), deferFiling },
  } as unknown as Deps
  return { deps, published, deferFiling, leases, siteSettings }
}

describe('refileUnfiledUploads', () => {
  it('publishes download.archived again for each upload never filed, deferring it first', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const t = setup()
    expect(await refileUnfiledUploads(t.deps, NOW)).toEqual({ published: 2 })
    expect(t.deferFiling.mock.calls).toEqual([
      ['a', NOW + 24 * 3_600_000],
      ['b', NOW + 24 * 3_600_000],
    ])
    expect(t.published).toEqual([
      expect.objectContaining({
        name: 'download.archived',
        payload: expect.objectContaining({ downloadId: 'download-a' }),
      }),
      expect.objectContaining({ name: 'download.archived', payload: expect.not.objectContaining({ uploadId: 'b' }) }),
    ])
    // The lease is let go, so the next run may hand what is still unfiled.
    expect(await t.leases.acquire('backfill-library-files', 'next', Date.now(), Date.now() + 60_000)).toBe(true)
    info.mockRestore()
  })

  it('hands nothing while metadata cools down, while another run holds the lease, or with no uploads', async () => {
    const cooling = setup()
    await cooling.siteSettings.set('metadata_busy_until', NOW + 60_000, NOW)
    expect(await refileUnfiledUploads(cooling.deps, NOW)).toEqual({ published: 0 })

    const held = setup()
    await held.leases.acquire('backfill-library-files', 'other', NOW, NOW + 60_000)
    expect(await refileUnfiledUploads(held.deps, NOW)).toEqual({ published: 0 })
    expect(held.published).toEqual([])

    expect(await refileUnfiledUploads(setup([]).deps, NOW)).toEqual({ published: 0 })
    expect(await refileUnfiledUploads({ ...setup().deps, downloadUploadsRepo: undefined } as Deps, NOW)).toEqual({
      published: 0,
    })
  })

  it('stops at a busy metadata service, and its filing waits out the cooldown', async () => {
    const t = setup([upload('a'), upload('b'), upload('c')])
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    // The library's filing, as it meets AirMeta busy: it holds the cooldown and throws.
    const filed: string[] = []
    const jobsRepo = createMemoryJobsRepo()
    t.deps.events = createEvents(
      { jobsRepo, jobQueue: createMemoryJobQueue() },
      () => [
        on(
          downloadArchived,
          'library.file-downloaded-file',
          async (file) => {
            filed.push(file.downloadId)
            const busy = new MetadataBusyError(120)
            await noteMetadataBusy(t.deps, busy, Date.now())
            throw busy
          },
          { readsMetadata: true },
        ),
      ],
      Date.now,
      metadataCooldownGate(t.deps),
    )
    expect(await refileUnfiledUploads(t.deps, NOW)).toEqual({ published: 1 })
    expect(filed).toEqual(['download-a'])
    expect(t.deferFiling).toHaveBeenCalledTimes(1)
    const [job] = [...jobsRepo.rows.values()]
    expect(job?.runAfter).toBeGreaterThanOrEqual(NOW + 120_000)
    expect(await t.siteSettings.get('metadata_busy_until')).toBe(job?.runAfter)
    // The next run hands nothing while the cooldown holds.
    expect(await refileUnfiledUploads(t.deps, Date.now())).toEqual({ published: 0 })
    error.mockRestore()
  })
})
