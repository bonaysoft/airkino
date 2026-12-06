import type { Env } from '@server/env'
import { createDownload, RequestRefusedDownloadError, resolveTorrentResourceRef } from '@server/modules/acquisition'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemoryLibraryCatalog } from '@server/modules/library/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { plainlyRequested } from '@server/test-support/requested-items'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryRequestsRepo } from '../testing'
import type { Deps } from './deps'
import { startDownloadForRequest } from './request-downloads'
import { approveRequest, createRequest } from './requests'

// Acquisition starts the download and reads the release a reference names; the requests decide.
vi.mock('@server/modules/acquisition', async (original) => ({
  ...(await original<typeof import('@server/modules/acquisition')>()),
  createDownload: vi.fn(async (_deps, _env, _actor, _key, input) => ({ id: 'download-1', ...input })),
  resolveTorrentResourceRef: vi.fn(),
}))

const alice = { userId: 'alice', isAdmin: false }
const admin = { userId: 'admin', isAdmin: true }
const env = { downloadResourceRefSecret: 'secret' } as unknown as Env

function setup(existing: unknown = null) {
  const libraryCatalog = createMemoryLibraryCatalog()
  const deps = {
    requestsRepo: createMemoryRequestsRepo(libraryCatalog),
    libraryCatalog,
    userSettings: createMemoryUserSettings(),
    siteSettings: createMemorySiteSettings(),
    mediaKinds: plainlyRequested(),
    downloadsRepo: { findByIdempotency: async () => existing },
  } as unknown as Deps
  return deps
}

function releases(title: string, mediaKey = 'tmdb:tv:81723') {
  vi.mocked(resolveTorrentResourceRef).mockResolvedValue({ mediaKey, title } as never)
}

const start = (deps: Deps, requestId: string, actor = admin) =>
  startDownloadForRequest(deps, env, actor, 'key-1', {
    resourceRef: 'torrent-ref:abc',
    downloaderId: 'nas',
    requestId,
  })

describe('startDownloadForRequest [spec: requests/fulfil]', () => {
  it('checks the request, then starts the download for the member who asked', async () => {
    const deps = setup()
    const request = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723', seasonNumber: 2 })
    await approveRequest(deps, admin, request.id)
    releases('Fake.Series.S02.1080p')
    await start(deps, request.id)
    expect(createDownload).toHaveBeenLastCalledWith(deps, env, admin, 'key-1', {
      resourceRef: 'torrent-ref:abc',
      downloaderId: 'nas',
      requestId: request.id,
      forUserId: 'alice',
    })
  })

  it('words the request refusing a release as a refused download', async () => {
    const deps = setup()
    const request = await createRequest(deps, alice, { mediaKey: 'tmdb:tv:81723', seasonNumber: 2 })
    releases('Fake.Series.S02.1080p')
    await expect(start(deps, request.id)).rejects.toMatchObject({ refusal: 'not-fulfillable' })
    await approveRequest(deps, admin, request.id)
    await expect(start(deps, request.id, alice)).rejects.toMatchObject({ refusal: 'forbidden' })
    releases('Fake.Series.S01.1080p')
    const mismatch = start(deps, request.id)
    await expect(mismatch).rejects.toBeInstanceOf(RequestRefusedDownloadError)
    await expect(mismatch).rejects.toMatchObject({ refusal: 'season-mismatch' })
    await expect(start(deps, crypto.randomUUID())).rejects.not.toBeInstanceOf(RequestRefusedDownloadError)
  })

  it('returns the download a repeated key started without checking the request again', async () => {
    vi.mocked(resolveTorrentResourceRef).mockClear()
    const deps = setup({ id: 'download-1' })
    await start(deps, 'request-gone')
    expect(resolveTorrentResourceRef).not.toHaveBeenCalled()
    expect(createDownload).toHaveBeenLastCalledWith(
      deps,
      env,
      admin,
      'key-1',
      expect.objectContaining({ forUserId: undefined }),
    )
  })

  it("leaves a reference that is not a release's to acquisition to refuse", async () => {
    vi.mocked(resolveTorrentResourceRef).mockClear()
    const deps = setup()
    await startDownloadForRequest(deps, env, admin, 'key-2', {
      resourceRef: 'magnet:?xt',
      downloaderId: 'nas',
      requestId: 'r',
    })
    expect(resolveTorrentResourceRef).not.toHaveBeenCalled()
  })
})
