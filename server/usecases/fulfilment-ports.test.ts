import { ResourceNotFoundError } from '@server/kernel/errors'
import { RequestRefusedDownloadError } from '@server/modules/acquisition'
import { fileCompletedUpload } from '@server/modules/library'
import { RequestForbiddenError, RequestSeasonMismatchError, RequestStateConflictError } from '@server/modules/requests'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { downloadEventsOf, downloadRequestsOf } from './fulfilment-ports'
import { notifyDownloadFailed } from './notifications'
import { settleRequestForDownload } from './request-fulfilment'
import { assertRequestFulfillable } from './requests'

vi.mock('./requests', () => ({ assertRequestFulfillable: vi.fn(async () => undefined) }))
vi.mock('./request-fulfilment', () => ({ settleRequestForDownload: vi.fn(async () => undefined) }))
vi.mock('./notifications', () => ({ notifyDownloadFailed: vi.fn(async () => undefined) }))
vi.mock('@server/modules/library', async (original) => ({
  ...(await original<typeof import('@server/modules/library')>()),
  fileCompletedUpload: vi.fn(async () => undefined),
}))

const listByDownloads = vi.fn(async () => [{ id: 'req-1' }])
const deps = { requestsRepo: { listByDownloads } } as never as Deps
const actor = { userId: 'admin', isAdmin: true }
const release = { mediaKey: 'tmdb:movie:550', title: 'Fight.Club.1999.1080p' }

describe('the requests behind the acquisition ports', () => {
  it('lets a download fetch for a request the requests module accepts', async () => {
    await downloadRequestsOf(() => deps).assertFulfillable(actor, 'req-1', release)
    expect(assertRequestFulfillable).toHaveBeenCalledWith(deps, actor, 'req-1', release)
  })

  it.each([
    [new RequestForbiddenError('Only an administrator can fulfil a request.'), 'forbidden'],
    [new RequestSeasonMismatchError('The request is for season 2.'), 'season-mismatch'],
    [new RequestStateConflictError('Only an approved request can be fulfilled.'), 'not-fulfillable'],
  ] as const)('words the request’s refusal %s as the acquisition module does', async (error, refusal) => {
    vi.mocked(assertRequestFulfillable).mockRejectedValueOnce(error)
    const refused = await downloadRequestsOf(() => deps)
      .assertFulfillable(actor, 'req-1', release)
      .catch((caught: unknown) => caught)
    expect(refused).toBeInstanceOf(RequestRefusedDownloadError)
    expect(refused).toMatchObject({ refusal, message: error.message })
  })

  it('passes on what is not a refusal, such as a request that is gone', async () => {
    const gone = new ResourceNotFoundError('Request not found.')
    vi.mocked(assertRequestFulfillable).mockRejectedValueOnce(gone)
    await expect(downloadRequestsOf(() => deps).assertFulfillable(actor, 'req-1', release)).rejects.toBe(gone)
  })

  it('reads the requests downloads fetch for, and grades a release by the request’s kind', async () => {
    const requests = downloadRequestsOf(() => deps)
    expect(await requests.listByDownloads(['dl-1'])).toEqual([{ id: 'req-1' }])
    expect(listByDownloads).toHaveBeenCalledWith(['dl-1'])
    expect(requests.releaseGrade('movie', 'Fight.Club.1999.2160p.WEB-DL')).toBe('2160p')
  })

  it('settles the request, tells of a failure and files an archived file as each happens', async () => {
    const events = downloadEventsOf(() => deps)
    const download = { id: 'dl-1', status: 'completed', requestId: 'req-1', spec: {} } as never
    await events.completed(download)
    expect(settleRequestForDownload).toHaveBeenCalledWith(deps, download)
    await events.failed(download)
    expect(notifyDownloadFailed).toHaveBeenCalledWith(deps, download)
    const file = { downloadId: 'dl-1' } as never
    await events.archived(file, 'secret')
    expect(fileCompletedUpload).toHaveBeenCalledWith(deps, 'secret', file)
  })
})
