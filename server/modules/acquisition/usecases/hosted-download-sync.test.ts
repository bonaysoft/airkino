import {
  CloudRefusedError,
  createEvents,
  licenseSynced,
  on,
  readInstanceIdentity,
  syncLicense,
} from '@server/modules/platform'
import {
  type Cloud,
  type CloudSync,
  CloudUnauthorizedError,
  CloudUnavailableError,
} from '@server/modules/platform/ports'
import {
  createMemoryJobQueue,
  createMemoryJobsRepo,
  createMemorySiteSettingsRepo,
} from '@server/modules/platform/testing'
import type { EventDelivery } from '@server/modules/platform/usecases/events'
import { getLicense, startClaim } from '@server/modules/platform/usecases/license'
import { createSecretSealer } from '@server/modules/platform/usecases/secret-sealer'
import { createSiteSettings } from '@server/modules/platform/usecases/site-settings'
import type { CloudAccount, CloudLicense, CloudService } from '@shared/settings'
import type { HostedAttachment } from '@shared/types/platform'
import { describe, expect, it, vi } from 'vitest'
import type { DownloaderRecord } from '../ports'
import type { Deps } from './deps'
import { followLicense } from './downloaders'

const SECRET = 'license-usecase-test-secret-0123456789'
const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const SERVICE = 'https://cloud.test/v1/hosted-download'
const MANAGE_URL = 'https://cloud.test/instances'
const CLOUD_LINKS = {
  manage: MANAGE_URL,
  editions: { pro: 'https://cloud.test/licenses?buy=1&productLine=airkino&edition=pro&instance=ins_1' },
  services: { hosted_download: 'https://cloud.test/cloud-services?service=hosted_download' },
}
const ACCOUNT: CloudAccount = { id: 'acc_1', name: 'Saltbo' }

const hostedService: CloudService = {
  key: 'hosted_download',
  endpoint: SERVICE,
  limits: { 'hosted_download.bytes_per_month': 107374182400, 'hosted_download.concurrent_tasks': 2 },
}

const proLicense: CloudLicense = {
  id: 'lic_pro',
  edition: 'pro',
  status: 'active',
  entitlements: ['pro'],
  limits: {},
  certificate: 'cert',
}

function hostedDownloader(patch: Partial<DownloaderRecord> = {}): DownloaderRecord {
  return {
    id: 'hosted-1',
    description: 'Hosted download',
    kind: 'airkino_cloud',
    config: { endpoint: '', credentials: {}, options: {} },
    enabled: true,
    healthStatus: 'unknown',
    healthMessage: null,
    healthCheckedAt: null,
    node: null,
    nodes: [],
    attachment: null,
    createdAt: '2026-12-02T09:00:00.000Z',
    updatedAt: '2026-12-02T09:00:00.000Z',
    ...patch,
  }
}

function setup(
  options: {
    account?: CloudAccount | null
    services?: CloudService[]
    license?: CloudLicense | null
    hosted?: DownloaderRecord | null
  } = {},
) {
  const siteSettingsRepo = createMemorySiteSettingsRepo()
  let hosted = options.hosted ?? null
  const state: Omit<CloudSync, 'instanceId'> & { known: boolean } = {
    account: options.account ?? null,
    services: options.services ?? [],
    links: CLOUD_LINKS,
    license: options.license ?? null,
    known: true,
  }
  const cloud = {
    generateKey: vi.fn(async () => ({ privateJwk: { kty: 'OKP', crv: 'Ed25519', x: 'x', d: 'd' }, thumbprint: 'tp' })),
    register: vi.fn(async () => {
      state.known = true
      return { instanceId: 'ins_1' }
    }),
    claim: vi.fn(async () => {
      if (!state.known) throw new CloudUnauthorizedError('unknown key')
      if (state.account) throw new CloudRefusedError('instance-claimed', 'The instance already belongs to an account.')
      return {
        userCode: 'WDJB-MJHT',
        verificationUri: 'https://cloud.test/claim',
        verificationUriComplete: 'https://cloud.test/claim?code=WDJB-MJHT',
        expiresIn: 900,
      }
    }),
    sync: vi.fn(async (): Promise<CloudSync> => {
      if (!state.known) throw new CloudUnauthorizedError('unknown key')
      return {
        instanceId: 'ins_1',
        account: state.account,
        services: state.services,
        links: state.links,
        license: state.license,
      }
    }),
    attach: vi.fn(
      async (..._args: unknown[]): Promise<HostedAttachment> => ({ attachmentId: 'att_1', status: 'pending' as const }),
    ),
    submitTask: vi.fn(),
    resumeTask: vi.fn(),
    withdrawTask: vi.fn(),
  } satisfies Cloud
  const deps = {
    licensing: {
      cloud,
      instanceUrl: 'https://airkino.test',
      version: '1.0.0',
    },
    siteSettings: createSiteSettings(
      siteSettingsRepo,
      createSecretSealer(() => SECRET),
    ),
    downloadersRepo: {
      getHosted: async () => hosted,
      ensureHosted: vi.fn(async () => {
        hosted ??= hostedDownloader()
        return hosted
      }),
      provisionHosted: vi.fn(async (_id: string, attachment: DownloaderRecord['attachment']) => {
        hosted = hostedDownloader({ ...hosted, enabled: true, attachment })
        return hosted
      }),
      revokeHosted: vi.fn(async () => {
        hosted = hostedDownloader({ ...hosted, enabled: false, node: null, attachment: null })
        return hosted
      }),
      issueJoinCode: vi.fn(async () => {}),
    },
    downloadsRepo: { failUnfinished: vi.fn(async () => [{ id: 'download-1' }]) },
    downloaderHub: { closeSessions: vi.fn(async () => {}) },
    streamBuffer: { deleteDownload: vi.fn(async () => {}) },
  }
  // As `composition.ts` lists it: acquisition follows the license a sync publishes.
  const jobsRepo = createMemoryJobsRepo()
  const events = createEvents(
    { jobsRepo, jobQueue: createMemoryJobQueue() },
    () => [on(licenseSynced, 'acquisition.follow-license', (synced) => followLicense(withEvents, synced, NOW))],
    () => NOW,
  )
  const withEvents = { ...deps, events } as unknown as Deps
  return {
    deps: withEvents,
    jobsRepo,
    fakes: deps,
    cloud,
    state,
    hosted: () => hosted,
    registrationKey: () => siteSettingsRepo.rows.get('cloud_registration_key'),
    siteSettingsRepo,
  }
}

describe('license sync', () => {
  it('registers a new key anonymously, stores it encrypted, and has no hosted downloader while unclaimed', async () => {
    const t = setup({ license: proLicense })
    expect(await syncLicense(t.deps, NOW)).toEqual({
      manageUrl: MANAGE_URL,
      instanceId: 'ins_1',
      services: [],
      license: { id: 'lic_pro', edition: 'pro', status: 'active', entitlements: ['pro'], limits: {} },
      syncedAt: '2026-12-02T10:00:00.000Z',
    })
    expect(t.registrationKey()?.value).toBeNull()
    expect(t.registrationKey()?.valueEncrypted).toMatch(/^v1\./u)
    expect(t.registrationKey()?.valueEncrypted).not.toContain('"d"')
    expect(t.cloud.register).toHaveBeenCalledOnce()
    expect(t.cloud.sync).toHaveBeenCalledWith(expect.anything(), {
      instanceUrl: 'https://airkino.test',
      version: '1.0.0',
    })
    // A license alone grants no cloud service (ADR 0011).
    expect(t.fakes.downloadersRepo.ensureHosted).not.toHaveBeenCalled()
    expect(t.cloud.attach).not.toHaveBeenCalled()
  })

  it('provisions the hosted downloader from the account’s services, with no license, and a one-hour join code until a node is bound', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    const synced = await syncLicense(t.deps, NOW)
    expect(synced).toMatchObject({
      account: ACCOUNT,
      services: [{ key: 'hosted_download', limits: hostedService.limits }],
    })
    expect(synced.license).toBeUndefined()
    expect(t.fakes.downloadersRepo.issueJoinCode).toHaveBeenCalledWith(
      expect.objectContaining({ downloaderId: 'hosted-1', expiresAt: NOW + 3_600_000 }),
    )
    expect(t.cloud.attach).toHaveBeenCalledWith(expect.anything(), SERVICE, {
      instanceUrl: 'https://airkino.test',
      joinUrl: 'https://airkino.test/api/downloaders/joins',
      downloaderId: 'hosted-1',
      joinCode: expect.stringMatching(/^akj_/u),
    })
    expect(t.hosted()?.attachment).toEqual({ attachmentId: 'att_1', status: 'pending' })

    // With a bound node the sync only confirms the attachment, and the cloud is not re-registered.
    const node = {
      id: 'node-1',
      publicKey: { kty: 'OKP' as const, crv: 'Ed25519' as const, x: 'n' },
      keyThumbprint: 'n',
      nodeName: null,
      agentVersion: null,
      platform: null,
      joinedAt: '2026-12-02T10:00:00Z',
      lastSeenAt: null,
    }
    t.fakes.downloadersRepo.ensureHosted.mockResolvedValueOnce(hostedDownloader({ node, nodes: [node] }))
    await syncLicense(t.deps, NOW)
    expect(t.cloud.attach).toHaveBeenLastCalledWith(
      expect.anything(),
      SERVICE,
      expect.not.objectContaining({ joinCode: expect.anything() }),
    )
    expect(t.cloud.register).toHaveBeenCalledOnce()
  })

  it('issues another join code while the cloud has joined fewer nodes than it wants [spec: hosted/several-nodes]', async () => {
    const node = {
      id: 'node-1',
      publicKey: { kty: 'OKP' as const, crv: 'Ed25519' as const, x: 'n' },
      keyThumbprint: 'n',
      nodeName: null,
      agentVersion: null,
      platform: null,
      joinedAt: '2026-12-02T10:00:00Z',
      lastSeenAt: null,
    }
    const t = setup({ account: ACCOUNT, services: [hostedService], hosted: hostedDownloader({ node, nodes: [node] }) })
    t.cloud.attach.mockResolvedValueOnce({
      attachmentId: 'att_1',
      status: 'joined',
      nodes: ['cloud-node-1'],
      nodesWanted: 2,
    })
    await syncLicense(t.deps, NOW)
    expect(t.cloud.attach).toHaveBeenCalledTimes(2)
    expect(t.cloud.attach.mock.calls[0]?.[2]).not.toHaveProperty('joinCode')
    expect(t.cloud.attach.mock.calls[1]?.[2]).toMatchObject({ joinCode: expect.stringMatching(/^akj_/u) })
    expect(t.fakes.downloadersRepo.issueJoinCode).toHaveBeenCalledOnce()

    // Once as many are joined as wanted, the sync only confirms the attachment.
    t.cloud.attach.mockResolvedValueOnce({ attachmentId: 'att_1', status: 'joined', nodes: ['a', 'b'], nodesWanted: 2 })
    await syncLicense(t.deps, NOW)
    expect(t.cloud.attach).toHaveBeenCalledTimes(3)
    expect(t.fakes.downloadersRepo.issueJoinCode).toHaveBeenCalledOnce()
  })

  it('enables a disabled hosted downloader before the cloud sends a node to it', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService], hosted: hostedDownloader({ enabled: false }) })
    await syncLicense(t.deps, NOW)
    const [first, second] = t.fakes.downloadersRepo.provisionHosted.mock.calls
    expect(first?.[1]).toBeNull()
    expect(second?.[1]).toEqual({ attachmentId: 'att_1', status: 'pending' })
    expect(t.fakes.downloadersRepo.provisionHosted.mock.invocationCallOrder[0]).toBeLessThan(
      t.cloud.attach.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('ends hosted download when the account’s services no longer list it', async () => {
    const t = setup({ account: ACCOUNT, services: [], license: proLicense, hosted: hostedDownloader() })
    await syncLicense(t.deps, NOW)
    expect(t.fakes.downloadersRepo.revokeHosted).toHaveBeenCalledWith('hosted-1', NOW)
    expect(t.fakes.downloaderHub.closeSessions).toHaveBeenCalledWith('hosted-1')
    expect(t.fakes.downloadsRepo.failUnfinished).toHaveBeenCalledWith(
      'hosted-1',
      'entitlement_ended',
      '2026-12-02T10:00:00.000Z',
    )
    expect(t.fakes.streamBuffer.deleteDownload).toHaveBeenCalledWith('download-1')
    expect(t.cloud.attach).not.toHaveBeenCalled()
  })

  it('saves a refused attachment as a state, and clears it once the node attaches', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    t.cloud.attach.mockRejectedValueOnce(new CloudRefusedError('quota-exhausted', 'used up'))
    const refused = await syncLicense(t.deps, NOW)
    expect(refused.hostedRefusal).toBe('quota-exhausted')
    // The downloader stays: Cloud aborts the node's tasks itself.
    expect(t.hosted()?.enabled).toBe(true)
    expect(t.fakes.downloadersRepo.revokeHosted).not.toHaveBeenCalled()

    const attached = await syncLicense(t.deps, NOW)
    expect(attached.hostedRefusal).toBeUndefined()

    t.cloud.attach.mockRejectedValueOnce(new CloudRefusedError('account-required', 'claim it'))
    expect((await syncLicense(t.deps, NOW)).hostedRefusal).toBe('account-required')
  })

  it('fails the sync when the cloud cannot attach for any other reason, keeps why, and retries it', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    t.cloud.attach.mockRejectedValueOnce(new Error('boom'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(syncLicense(t.deps, NOW)).rejects.toThrow('boom')
    // The license shows why, the edition too, and the subscriber is kept to run again.
    expect(await getLicense(t.deps)).toMatchObject({ account: ACCOUNT, hostedFailure: 'attach-failed' })
    expect((await getLicense(t.deps)).hostedRefusal).toBeUndefined()
    const [job] = [...t.jobsRepo.rows.values()]
    expect(job).toMatchObject({ kind: 'event_delivery', status: 'queued' })
    expect((job?.payload as EventDelivery).event).toEqual(licenseSynced({ hostedDownloadEndpoint: SERVICE }))

    // The cloud's own errors fail it as they would any call to it.
    t.cloud.attach.mockRejectedValueOnce(new CloudUnavailableError('down'))
    await expect(syncLicense(t.deps, NOW)).rejects.toBeInstanceOf(CloudUnavailableError)
    expect((await getLicense(t.deps)).hostedFailure).toBe('cloud-unavailable')
    t.cloud.attach.mockRejectedValueOnce(new CloudRefusedError('instance-claimed', 'taken'))
    await expect(syncLicense(t.deps, NOW)).rejects.toMatchObject({ reason: 'instance-claimed' })

    // The next sync that attaches clears it.
    expect((await syncLicense(t.deps, NOW)).hostedFailure).toBeUndefined()
    error.mockRestore()
  })

  it('follows the same sync twice to the same downloader and refusal', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    t.cloud.attach.mockRejectedValue(new CloudRefusedError('quota-exhausted', 'used up'))
    await syncLicense(t.deps, NOW)
    await followLicense(t.deps, { hostedDownloadEndpoint: SERVICE }, NOW)
    expect(t.fakes.downloadersRepo.ensureHosted).toHaveBeenCalledTimes(2)
    expect(t.hosted()).toMatchObject({ id: 'hosted-1', enabled: true })
    expect((await getLicense(t.deps)).hostedRefusal).toBe('quota-exhausted')

    await followLicense(t.deps, { hostedDownloadEndpoint: null }, NOW)
    await followLicense(t.deps, { hostedDownloadEndpoint: null }, NOW)
    expect(t.fakes.downloadersRepo.revokeHosted).toHaveBeenCalledTimes(2)
    expect(t.hosted()?.enabled).toBe(false)
    expect((await getLicense(t.deps)).hostedRefusal).toBeUndefined()
  })

  it('asks the cloud as the registered instance only, and keeps an instance-claimed refusal to retry', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    await expect(followLicense(t.deps, { hostedDownloadEndpoint: SERVICE }, NOW)).rejects.toBeInstanceOf(
      CloudUnauthorizedError,
    )
    await syncLicense(t.deps, NOW)
    t.cloud.attach.mockRejectedValueOnce(new CloudRefusedError('instance-claimed', 'taken'))
    await expect(followLicense(t.deps, { hostedDownloadEndpoint: SERVICE }, NOW)).rejects.toMatchObject({
      reason: 'instance-claimed',
    })
  })

  it('registers again when the cloud no longer knows a registered key, but not after a fresh registration', async () => {
    const t = setup()
    await syncLicense(t.deps, NOW)
    t.state.known = false
    await syncLicense(t.deps, NOW)
    expect(t.cloud.register).toHaveBeenCalledTimes(2)
    expect(t.cloud.sync).toHaveBeenCalledTimes(3)

    const fresh = setup()
    fresh.cloud.sync.mockRejectedValueOnce(new CloudUnauthorizedError('still unknown'))
    await expect(syncLicense(fresh.deps, NOW)).rejects.toBeInstanceOf(CloudUnauthorizedError)
    expect(fresh.cloud.register).toHaveBeenCalledOnce()
  })
})

describe('claims (ADR 0011)', () => {
  it('registers first, then returns the cloud’s code, link and expiry', async () => {
    const t = setup()
    expect(await startClaim(t.deps, NOW)).toEqual({
      userCode: 'WDJB-MJHT',
      verificationUri: 'https://cloud.test/claim',
      verificationUriComplete: 'https://cloud.test/claim?code=WDJB-MJHT',
      expiresAt: '2026-12-02T10:15:00.000Z',
    })
    expect(t.cloud.register).toHaveBeenCalledOnce()
    expect(t.cloud.claim).toHaveBeenCalledOnce()
  })

  it('registers again and retries when the cloud no longer knows the key', async () => {
    const t = setup()
    await syncLicense(t.deps, NOW)
    t.state.known = false
    await startClaim(t.deps, NOW)
    expect(t.cloud.register).toHaveBeenCalledTimes(2)
    expect(t.cloud.claim).toHaveBeenCalledTimes(2)
  })

  it('syncs the account it already belongs to, and refuses the claim', async () => {
    const t = setup({ account: ACCOUNT })
    const claim = startClaim(t.deps, NOW)
    await expect(claim).rejects.toBeInstanceOf(CloudRefusedError)
    await expect(claim).rejects.toMatchObject({ reason: 'instance-claimed' })
    expect((await getLicense(t.deps)).account).toEqual(ACCOUNT)
  })
})

describe('the instance identity a transport signs with', () => {
  it('is nothing before the instance registers, then its registration with the key', async () => {
    const t = setup({ license: proLicense })
    expect(await readInstanceIdentity(t.deps)).toBeNull()
    await syncLicense(t.deps, NOW)
    expect(await readInstanceIdentity(t.deps)).toMatchObject({
      instanceId: 'ins_1',
      license: { id: 'lic_pro' },
      privateJwk: { kty: 'OKP', d: 'd' },
    })
  })

  it('leaves out a key sealed under another instance secret, and keeps the registration', async () => {
    const t = setup({ license: proLicense })
    await syncLicense(t.deps, NOW)
    const elsewhere = {
      siteSettings: createSiteSettings(
        t.siteSettingsRepo,
        createSecretSealer(() => `${SECRET}-changed`),
      ),
    }
    const identity = await readInstanceIdentity(elsewhere)
    expect(identity).toMatchObject({ instanceId: 'ins_1', license: { id: 'lic_pro' } })
    expect(identity).not.toHaveProperty('privateJwk')
  })
})
