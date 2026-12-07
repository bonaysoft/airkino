import { describe, expect, it, vi } from 'vitest'
import type { Cloud, CloudSync, Events, JobsRepo } from '../ports'
import { createMemoryJobsRepo, createMemorySiteSettings } from '../testing'
import { createLicenseSync, getLicenseSync } from './license'

const NOW = Date.UTC(2026, 11, 7, 8)

const synced: CloudSync = {
  instanceId: 'ins_1',
  account: { id: 'acct_1', name: 'Home' },
  services: [{ key: 'hosted-download', endpoint: 'https://dl.cloud.test', limits: { concurrent: 2 } }],
  links: { manage: 'https://cloud.test/manage', editions: {}, services: {} },
  license: {
    id: 'lic_1',
    edition: 'plus',
    status: 'active',
    entitlements: ['hosted-download'],
    limits: { members: 10 },
  },
}

function fixture(jobsRepo: JobsRepo = createMemoryJobsRepo()) {
  const cloud = {
    generateKey: vi.fn(async () => ({ privateJwk: { kty: 'OKP' }, thumbprint: 'thumb' })),
    register: vi.fn(async () => ({ instanceId: 'ins_1' })),
    sync: vi.fn(async () => synced),
  } as unknown as Cloud
  const events: Events = { publish: vi.fn(async () => undefined) } as unknown as Events
  const deps = {
    siteSettings: createMemorySiteSettings(),
    licensing: { cloud, instanceUrl: 'https://airkino.test', version: '1.0.0' },
    events,
    jobsRepo,
  }
  return { deps, cloud }
}

describe('license syncs', () => {
  it('records a sync as a finished job holding the license it brought, readable by its id', async () => {
    const jobsRepo = createMemoryJobsRepo()
    const { deps, cloud } = fixture(jobsRepo)

    const sync = await createLicenseSync(deps, NOW)

    expect(cloud.sync).toHaveBeenCalledOnce()
    expect(sync).toEqual({
      id: expect.any(String),
      syncedAt: '2026-12-07T08:00:00.000Z',
      license: {
        manageUrl: 'https://cloud.test/manage',
        instanceId: 'ins_1',
        account: { id: 'acct_1', name: 'Home' },
        services: [{ key: 'hosted-download', limits: { concurrent: 2 } }],
        license: {
          id: 'lic_1',
          edition: 'plus',
          status: 'active',
          entitlements: ['hosted-download'],
          limits: { members: 10 },
        },
        syncedAt: '2026-12-07T08:00:00.000Z',
      },
    })
    expect(jobsRepo.rows.get(sync.id)).toMatchObject({ kind: 'license_sync', status: 'succeeded', finishedAt: NOW })
    await expect(getLicenseSync(deps, sync.id)).resolves.toEqual(sync)
  })

  it('reads no sync that is missing or is another kind of job', async () => {
    const jobsRepo = createMemoryJobsRepo()
    const { deps } = fixture(jobsRepo)
    const sync = await createLicenseSync(deps, NOW)
    const job = jobsRepo.rows.get(sync.id)
    if (job) await jobsRepo.insert({ ...job, id: 'claim-1', kind: 'license_claim' })

    await expect(getLicenseSync(deps, 'missing')).resolves.toBeNull()
    await expect(getLicenseSync(deps, 'claim-1')).resolves.toBeNull()
  })

  it('dates a sync by when it was queued when it has no finish time', async () => {
    const jobsRepo = createMemoryJobsRepo()
    const { deps } = fixture(jobsRepo)
    const sync = await createLicenseSync(deps, NOW)
    const job = jobsRepo.rows.get(sync.id)
    if (job) jobsRepo.rows.set(sync.id, { ...job, finishedAt: null, createdAt: NOW - 60_000 })

    await expect(getLicenseSync(deps, sync.id)).resolves.toMatchObject({ syncedAt: '2026-12-07T07:59:00.000Z' })
  })

  it('records nothing when the sync fails', async () => {
    const jobsRepo = createMemoryJobsRepo()
    const { deps, cloud } = fixture(jobsRepo)
    vi.mocked(cloud.sync).mockRejectedValueOnce(new Error('cloud down'))

    await expect(createLicenseSync(deps, NOW)).rejects.toThrow('cloud down')
    expect(jobsRepo.rows.size).toBe(0)
  })
})
