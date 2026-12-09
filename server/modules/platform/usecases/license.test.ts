import { describe, expect, it, vi } from 'vitest'
import type { Cloud, CloudSync, Events, JobsRepo } from '../ports'
import { createMemoryJobsRepo, createMemorySiteSettings } from '../testing'
import { createLicenseSync, getLicenseCertificateImage, getLicenseSync } from './license'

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
  rules: null,
}

function fixture(jobsRepo: JobsRepo = createMemoryJobsRepo()) {
  const cloud = {
    generateKey: vi.fn(async () => ({ privateJwk: { kty: 'OKP' }, thumbprint: 'thumb' })),
    register: vi.fn(async () => ({ instanceId: 'ins_1' })),
    sync: vi.fn(async () => synced),
    fetchCertificateImage: vi.fn(async () => ({
      status: 'ok' as const,
      svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      sha256: 'sha_cert_1',
    })),
  } as unknown as Cloud
  const events: Events = { publish: vi.fn(async () => undefined) } as unknown as Events
  const deps = {
    siteSettings: createMemorySiteSettings(),
    licensing: { cloud, instanceUrl: 'https://app.test', version: '1.0.0' },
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

  it('fetches and caches the certificate image on sync, skips unchanged hashes, and clears it when removed', async () => {
    const { deps, cloud } = fixture()
    const withImage: CloudSync = {
      ...synced,
      license: {
        ...(synced.license as NonNullable<CloudSync['license']>),
        certificateImage: { url: 'https://cloud.test/v1/licenses/lic_1/certificate-image', sha256: 'sha_cert_1' },
      },
    }
    vi.mocked(cloud.sync).mockResolvedValue(withImage)

    await createLicenseSync(deps, NOW)
    expect(cloud.fetchCertificateImage).toHaveBeenCalledTimes(1)
    await expect(getLicenseCertificateImage(deps, NOW)).resolves.toEqual({
      sha256: 'sha_cert_1',
      svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    })

    await createLicenseSync(deps, NOW + 1_000)
    expect(cloud.fetchCertificateImage).toHaveBeenCalledTimes(1)

    vi.mocked(cloud.sync).mockResolvedValueOnce({ ...synced, license: null })
    await createLicenseSync(deps, NOW + 2_000)
    await expect(getLicenseCertificateImage(deps, NOW + 2_000)).resolves.toBeNull()
  })

  it('keeps license sync green if certificate image fetch fails, then fetches on demand when read', async () => {
    const { deps, cloud } = fixture()
    const withImage: CloudSync = {
      ...synced,
      license: {
        ...(synced.license as NonNullable<CloudSync['license']>),
        certificateImage: { url: 'https://cloud.test/v1/licenses/lic_1/certificate-image', sha256: 'sha_cert_1' },
      },
    }
    vi.mocked(cloud.sync).mockResolvedValue(withImage)
    vi.mocked(cloud.fetchCertificateImage).mockRejectedValueOnce(new Error('temporary outage'))

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      await expect(createLicenseSync(deps, NOW)).resolves.toMatchObject({ syncedAt: '2026-12-07T08:00:00.000Z' })
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }

    await expect(getLicenseCertificateImage(deps, NOW + 1_000)).resolves.toEqual({
      sha256: 'sha_cert_1',
      svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    })

    vi.mocked(cloud.fetchCertificateImage).mockRejectedValueOnce(new Error('cloud unreachable'))
    await deps.siteSettings.set(
      'cloud_registration',
      {
        ...(await deps.siteSettings.get('cloud_registration'))!,
        license: {
          ...(synced.license as NonNullable<CloudSync['license']>),
          certificateImage: { url: 'https://cloud.test/v1/licenses/lic_1/certificate-image', sha256: 'sha_cert_2' },
        },
      },
      NOW + 2_000,
    )
    await expect(getLicenseCertificateImage(deps, NOW + 2_000)).resolves.toEqual({
      sha256: 'sha_cert_1',
      svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    })
  })
})
