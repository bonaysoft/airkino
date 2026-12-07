import { ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryJobQueue, createMemoryJobsRepo } from '@server/modules/platform/testing'
import { describe, expect, it } from 'vitest'
import { createMemorySubscriptionsRepo, subscriptionRecord } from '../testing'
import type { Deps } from './deps'
import { getImportList, getImportListSync, requestImportListSync } from './import-lists'

function setup() {
  const subscriptionsRepo = createMemorySubscriptionsRepo()
  const jobsRepo = createMemoryJobsRepo()
  const deps = { subscriptionsRepo, jobsRepo, jobQueue: createMemoryJobQueue() } as unknown as Deps
  const list = subscriptionRecord({
    id: 'list-1',
    userId: 'alice',
    source: 'list',
    sourceKey: 'mdblist:a/b',
    title: 'Best of the 2020s',
    url: 'https://mdblist.com/lists/a/b',
    frequency: 'weekly',
    action: 'request',
    checkedAt: Date.UTC(2026, 11, 6),
    lastResult: { scanned: 12, held: 4, added: 3, saved: 0, watched: 0, requested: 2, unmatched: 1, pending: 0 },
  })
  subscriptionsRepo.rows.push(
    list,
    subscriptionRecord({ id: 'list-2', userId: 'alice', source: 'list', sourceKey: 'tmdb:9' }),
    subscriptionRecord({ id: 'artist-1', userId: 'alice', source: 'artist', sourceKey: 'a' }),
  )
  return { deps, jobsRepo }
}

describe('one import list', () => {
  it("reads a member's own list, and no other member's list or other kind of follow", async () => {
    const { deps } = setup()
    await expect(getImportList(deps, 'alice', 'list-1')).resolves.toMatchObject({
      id: 'list-1',
      url: 'https://mdblist.com/lists/a/b',
      title: 'Best of the 2020s',
      frequency: 'weekly',
      policy: 'request',
      itemCount: 12,
      inLibraryCount: 4,
      lastSyncedAt: '2026-12-06T00:00:00.000Z',
    })
    await expect(getImportList(deps, 'bob', 'list-1')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(getImportList(deps, 'alice', 'artist-1')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(getImportList(deps, 'alice', 'missing')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('reads a sync only through the list it syncs and the member who asked', async () => {
    const { deps, jobsRepo } = setup()
    const { sync, created } = await requestImportListSync(deps, 'alice', 'list-1')
    expect(created).toBe(true)
    expect(sync).toMatchObject({ importListId: 'list-1', status: 'queued', startedAt: null, completedAt: null })

    await expect(getImportListSync(deps, 'alice', 'list-1', sync.id)).resolves.toEqual(sync)
    await expect(getImportListSync(deps, 'alice', 'list-2', sync.id)).resolves.toBeNull()
    await expect(getImportListSync(deps, 'alice', 'list-1', 'missing')).resolves.toBeNull()
    await expect(getImportListSync(deps, 'bob', 'list-1', sync.id)).rejects.toBeInstanceOf(ResourceNotFoundError)

    const job = jobsRepo.rows.get(sync.id)
    if (!job) throw new Error('the sync was not queued')
    jobsRepo.rows.set(sync.id, {
      ...job,
      status: 'succeeded',
      startedAt: Date.UTC(2026, 11, 7, 1),
      finishedAt: Date.UTC(2026, 11, 7, 2),
    })
    await expect(getImportListSync(deps, 'alice', 'list-1', sync.id)).resolves.toMatchObject({
      status: 'completed',
      startedAt: '2026-12-07T01:00:00.000Z',
      completedAt: '2026-12-07T02:00:00.000Z',
    })

    jobsRepo.rows.set('other-member', {
      ...job,
      id: 'other-member',
      payload: { userId: 'bob', subscriptionId: 'list-1' },
    })
    await expect(getImportListSync(deps, 'alice', 'list-1', 'other-member')).resolves.toBeNull()
    jobsRepo.rows.set('other-kind', { ...job, id: 'other-kind', kind: 'storage_scan' })
    await expect(getImportListSync(deps, 'alice', 'list-1', 'other-kind')).resolves.toBeNull()
  })
})
