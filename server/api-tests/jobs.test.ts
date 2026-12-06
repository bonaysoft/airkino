import { env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { enqueueJob, type JobHandler, type JobHandlers, latestJob, recoverJobs, runJob } from '@server/modules/platform'
import { createMemoryJobQueue } from '@server/modules/platform/testing'
import { JOB_LEASE_MS } from '@server/modules/platform/usecases/jobs'
import { createJobsRepo, createLeasesRepo } from '@server/modules/platform/wiring'
import { describe, expect, it, vi } from 'vitest'

const NOW = 1_800_000_000_000

function fixture() {
  const deps = { jobsRepo: createJobsRepo(createDb(env)), jobQueue: createMemoryJobQueue() }
  const scan = vi.fn<JobHandler>(async () => ({ status: 'succeeded' }))
  return { deps, scan, handlers: { storage_scan: scan } as unknown as JobHandlers }
}

describe('jobs in D1', () => {
  it('replaced the tables that each kept their own queue, lease or retry state', async () => {
    const tables = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>()
    const names = tables.results.map((table) => table.name)
    expect(names).toEqual(expect.arrayContaining(['jobs', 'leases', 'unidentified_files']))
    for (const gone of [
      'background_tasks',
      'connector_sync_jobs',
      'storage_scans',
      'dispatch_lanes',
      'dpop_replays',
      'storage_scan_files',
    ]) {
      expect(names).not.toContain(gone)
    }
  })

  it('stores a job with its JSON, and keeps one unfinished job per kind and key', async () => {
    const { deps, handlers } = fixture()
    const key = crypto.randomUUID()
    const first = await enqueueJob(
      deps,
      { kind: 'storage_scan', dedupeKey: key, payload: { path: 'Movies', nested: { deep: [1, 2] } } },
      NOW,
    )
    expect(await deps.jobsRepo.get(first.job.id)).toEqual(first.job)
    const again = await enqueueJob(deps, { kind: 'storage_scan', dedupeKey: key, payload: { path: 'Other' } }, NOW + 1)
    expect(again).toEqual({ job: first.job, created: false })
    expect((await enqueueJob(deps, { kind: 'subscription_check', dedupeKey: key, payload: null }, NOW)).created).toBe(
      true,
    )

    await runJob(deps, first.job.id, handlers, () => NOW + 2)
    const next = await enqueueJob(deps, { kind: 'storage_scan', dedupeKey: key, payload: { path: 'Next' } }, NOW + 3)
    expect(next.created).toBe(true)
    expect((await latestJob(deps, 'storage_scan', key))?.id).toBe(next.job.id)
    const other = crypto.randomUUID()
    await enqueueJob(deps, { kind: 'storage_scan', dedupeKey: other, payload: 'other' }, NOW)
    expect(
      (await deps.jobsRepo.listRecentByKeys('storage_scan', [key, other, 'never'], 1)).map((job) => job.payload),
    ).toEqual([{ path: 'Next' }, 'other'])
    expect(await deps.jobsRepo.listRecentByKeys('storage_scan', [], 5)).toEqual([])
    expect(
      await env.DB.prepare(
        "INSERT INTO jobs (id, kind, payload, status, run_after, created_at, updated_at) VALUES ('x', 'unknown', '{}', 'queued', 0, 0, 0)",
      )
        .run()
        .catch(() => 'refused'),
    ).toBe('refused')
  })

  it('runs a job in passes, keeping its progress between them', async () => {
    const { deps, scan, handlers } = fixture()
    const { job } = await enqueueJob(deps, { kind: 'storage_scan', payload: { path: '' } }, NOW)
    scan
      .mockResolvedValueOnce({ status: 'queued', progress: { cursor: 'page-2', addedCount: 4 } })
      .mockResolvedValueOnce({ status: 'succeeded', progress: { cursor: null, addedCount: 9 }, result: { done: true } })
    await runJob(deps, job.id, handlers, () => NOW + 10)
    expect(await deps.jobsRepo.get(job.id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      runAfter: NOW + 10,
      progress: { cursor: 'page-2', addedCount: 4 },
      leaseOwner: null,
      leaseExpiresAt: null,
    })
    expect(deps.jobQueue.sent).toEqual([{ jobId: job.id, delaySeconds: undefined }])
    await runJob(deps, job.id, handlers, () => NOW + 20)
    expect(scan).toHaveBeenLastCalledWith(expect.objectContaining({ progress: { cursor: 'page-2', addedCount: 4 } }))
    expect(await deps.jobsRepo.get(job.id)).toMatchObject({
      status: 'succeeded',
      progress: { cursor: null, addedCount: 9 },
      result: { done: true },
      startedAt: NOW + 10,
      finishedAt: NOW + 20,
    })
  })

  it('takes over an interrupted run once its lease expired, and drops what the first holder stores later', async () => {
    const { deps, scan, handlers } = fixture()
    const { job } = await enqueueJob(deps, { kind: 'storage_scan', payload: null }, NOW)
    // A worker starts the job and is stopped: the job stays running under its lease.
    const interrupted = await deps.jobsRepo.claim(job.id, 'stopped-worker', NOW, NOW + JOB_LEASE_MS)
    expect(interrupted).toMatchObject({ status: 'running', attempts: 1, leaseOwner: 'stopped-worker' })

    // Nobody starts it while the lease holds, and recovery leaves it alone.
    await runJob(deps, job.id, handlers, () => NOW + JOB_LEASE_MS)
    expect(scan).not.toHaveBeenCalled()
    expect(await recoverJobs(deps, 'storage_scan', NOW + JOB_LEASE_MS)).toBe(0)

    // Once it expired, recovery wakes the job and the next delivery takes it over.
    const after = NOW + JOB_LEASE_MS + 1
    await recoverJobs(deps, 'storage_scan', after)
    expect(deps.jobQueue.sent).toContainEqual({ jobId: job.id, delaySeconds: undefined })
    await runJob(deps, job.id, handlers, () => after)
    expect(scan).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: job.id, attempts: 2 }))
    expect(await deps.jobsRepo.get(job.id)).toMatchObject({ status: 'succeeded', startedAt: NOW, finishedAt: after })

    const late = { status: 'failed', result: null, error: 'late', now: after + 1 } as const
    expect(await deps.jobsRepo.finish(job.id, 'stopped-worker', late)).toBeNull()
    expect(await deps.jobsRepo.renew(job.id, 'stopped-worker', after, after + JOB_LEASE_MS)).toBe(false)
    expect(await deps.jobsRepo.get(job.id)).toMatchObject({ status: 'succeeded', error: null })
  })

  it('lists a kind newest first, and purges only the old finished jobs of the kinds named', async () => {
    const { deps, handlers } = fixture()
    const kind = 'subscription_check'
    const run = { ...handlers, [kind]: async () => ({ status: 'succeeded' }) } as JobHandlers
    const old = (await enqueueJob(deps, { kind, payload: 'old' }, NOW)).job
    const oldUnfinished = (await enqueueJob(deps, { kind, payload: 'old-unfinished' }, NOW)).job
    const recent = (await enqueueJob(deps, { kind, payload: 'recent' }, NOW + 1_000)).job
    const scan = (await enqueueJob(deps, { kind: 'storage_scan', payload: 'scan' }, NOW)).job
    for (const job of [old, recent, scan]) await runJob(deps, job.id, run, () => NOW + 2_000)

    const page = await deps.jobsRepo.list({ kind, page: 1, pageSize: 2 })
    expect(page.total).toBe(3)
    expect(page.items[0].id).toBe(recent.id)
    expect((await deps.jobsRepo.list({ kind, page: 2, pageSize: 2 })).items).toHaveLength(1)
    expect((await deps.jobsRepo.listUnfinished(kind, 10)).map((job) => job.id)).toEqual([oldUnfinished.id])

    expect(await deps.jobsRepo.purgeFinished([kind], NOW + 500)).toBe(1)
    expect(await deps.jobsRepo.purgeFinished([], NOW + 500)).toBe(0)
    expect(await deps.jobsRepo.get(old.id)).toBeNull()
    for (const kept of [oldUnfinished, recent, scan]) expect(await deps.jobsRepo.get(kept.id)).not.toBeNull()
    expect(await deps.jobsRepo.failQueued(oldUnfinished.id, 'dispatch', NOW + 3_000)).toBe(true)
    expect(await deps.jobsRepo.failQueued(oldUnfinished.id, 'dispatch', NOW + 3_000)).toBe(false)
    expect(await deps.jobsRepo.get(oldUnfinished.id)).toMatchObject({ status: 'failed', error: 'dispatch' })
  })

  it('leaves a tombstoned job out of every read and write, and lets its key be held again', async () => {
    const { deps, scan, handlers } = fixture()
    const key = crypto.randomUUID()
    const { job } = await enqueueJob(deps, { kind: 'storage_scan', dedupeKey: key, payload: null }, NOW)
    await env.DB.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?')
      .bind(NOW + 1, job.id)
      .run()

    expect(await deps.jobsRepo.get(job.id)).toBeNull()
    expect(await latestJob(deps, 'storage_scan', key)).toBeNull()
    expect(await deps.jobsRepo.listUnfinished('storage_scan', 100)).not.toContainEqual(
      expect.objectContaining({ id: job.id }),
    )
    expect((await deps.jobsRepo.list({ kind: 'storage_scan', page: 1, pageSize: 100 })).items).not.toContainEqual(
      expect.objectContaining({ id: job.id }),
    )
    expect(await deps.jobsRepo.claim(job.id, 'worker', NOW + 2, NOW + JOB_LEASE_MS)).toBeNull()
    expect(await deps.jobsRepo.failQueued(job.id, 'dispatch', NOW + 2)).toBe(false)
    await runJob(deps, job.id, handlers, () => NOW + 2)
    expect(scan).not.toHaveBeenCalled()

    // The tombstone no longer holds the key, so the next job of that key is created.
    const next = await enqueueJob(deps, { kind: 'storage_scan', dedupeKey: key, payload: null }, NOW + 3)
    expect(next.created).toBe(true)

    // A job tombstoned while running drops what its holder stores later.
    expect(await deps.jobsRepo.claim(next.job.id, 'worker', NOW + 4, NOW + JOB_LEASE_MS)).not.toBeNull()
    await env.DB.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?')
      .bind(NOW + 5, next.job.id)
      .run()
    expect(await deps.jobsRepo.renew(next.job.id, 'worker', NOW + 6, NOW + JOB_LEASE_MS)).toBe(false)
    const done = { status: 'succeeded' as const, result: null, error: null, now: NOW + 6 }
    expect(await deps.jobsRepo.finish(next.job.id, 'worker', done)).toBeNull()
    expect(
      await deps.jobsRepo.requeue(next.job.id, 'worker', { runAfter: NOW, resetAttempts: false, now: NOW + 6 }),
    ).toBeNull()

    // The purge removes finished history and tombstones alike, for good.
    await env.DB.prepare("UPDATE jobs SET status = 'failed' WHERE id = ?").bind(job.id).run()
    await deps.jobsRepo.purgeFinished(['storage_scan'], NOW + 10)
    expect(await env.DB.prepare('SELECT id FROM jobs WHERE id = ?').bind(job.id).first()).toBeNull()
  })
})

describe('leases in D1', () => {
  it('gives a key to one owner at a time, until it expires or is released', async () => {
    const leases = createLeasesRepo(createDb(env))
    const key = `test:${crypto.randomUUID()}`
    expect(await leases.acquire(key, 'first', NOW, NOW + 60_000)).toBe(true)
    expect(await leases.acquire(key, 'second', NOW + 59_999, NOW + 120_000)).toBe(false)
    // Someone who does not hold the key cannot release it.
    await leases.release(key, 'second', NOW + 1)
    expect(await leases.acquire(key, 'second', NOW + 2, NOW + 120_000)).toBe(false)

    await leases.release(key, 'first', NOW + 3)
    expect(await leases.acquire(key, 'second', NOW + 3, NOW + 120_000)).toBe(true)
    // An expired claim is taken over, and its old owner can no longer release the new one.
    expect(await leases.acquire(key, 'third', NOW + 120_000, NOW + 180_000)).toBe(true)
    await leases.release(key, 'second', NOW + 120_001)
    expect(await leases.acquire(key, 'fourth', NOW + 120_002, NOW + 180_000)).toBe(false)
  })

  it('holds a key that is never released until it expires, so a proof is accepted once', async () => {
    const leases = createLeasesRepo(createDb(env))
    const proof = `dpop-proof:airkino-node:thumb:${crypto.randomUUID()}`
    expect(await leases.acquire(proof, 'thumb', NOW, NOW + 300_000)).toBe(true)
    expect(await leases.acquire(proof, 'thumb', NOW + 1, NOW + 300_001)).toBe(false)
    expect(await leases.acquire(proof, 'thumb', NOW + 299_999, NOW + 600_000)).toBe(false)
  })

  it('lets a tombstoned claim be taken over, and its owner no longer release it', async () => {
    const leases = createLeasesRepo(createDb(env))
    const key = `test:${crypto.randomUUID()}`
    expect(await leases.acquire(key, 'first', NOW, NOW + 60_000)).toBe(true)
    await env.DB.prepare('UPDATE leases SET deleted_at = ? WHERE key = ?')
      .bind(NOW + 1, key)
      .run()
    await leases.release(key, 'first', NOW + 2)
    expect(await env.DB.prepare('SELECT expires_at FROM leases WHERE key = ?').bind(key).first('expires_at')).toBe(
      NOW + 60_000,
    )
    expect(await leases.acquire(key, 'second', NOW + 2, NOW + 60_000)).toBe(true)
    expect(await env.DB.prepare('SELECT deleted_at FROM leases WHERE key = ?').bind(key).first('deleted_at')).toBeNull()
    expect(await leases.acquire(key, 'third', NOW + 3, NOW + 60_000)).toBe(false)
  })

  it('purges the claims that expired', async () => {
    const leases = createLeasesRepo(createDb(env))
    const [expired, live] = [`test:${crypto.randomUUID()}`, `test:${crypto.randomUUID()}`]
    await leases.acquire(expired, 'a', NOW, NOW + 1_000)
    await leases.acquire(live, 'a', NOW, NOW + 60_000)
    expect(await leases.purgeExpired(NOW + 2_000)).toBeGreaterThanOrEqual(1)
    const left = await env.DB.prepare('SELECT key FROM leases WHERE key IN (?, ?)').bind(expired, live).all()
    expect(left.results).toEqual([{ key: live }])
  })
})
