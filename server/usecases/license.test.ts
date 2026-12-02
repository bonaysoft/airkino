import type { HostedRefusal } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { getLicense, LicensingUnavailableError, startClaim, syncLicense } from './license'
import {
  type Charter,
  type CharterAccount,
  type CharterLicense,
  CharterRefusedError,
  type CharterService,
  type CharterSync,
  CharterUnauthorizedError,
  type DownloaderRecord,
  type InstanceRegistrationRecord,
} from './ports'

const SECRET = 'license-usecase-test-secret-0123456789'
const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const SERVICE = 'https://charter.test/v1/hosted-download'
const MANAGE_URL = 'https://charter.test/instances'
const ACCOUNT: CharterAccount = { id: 'acc_1', name: 'Saltbo' }

const hostedService: CharterService = {
  key: 'hosted_download',
  endpoint: SERVICE,
  limits: { 'hosted_download.bytes_per_month': 107374182400, 'hosted_download.concurrent_tasks': 2 },
}

const proLicense: CharterLicense = {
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
    attachment: null,
    createdAt: '2026-12-02T09:00:00.000Z',
    updatedAt: '2026-12-02T09:00:00.000Z',
    ...patch,
  }
}

function setup(
  options: {
    account?: CharterAccount | null
    services?: CharterService[]
    license?: CharterLicense | null
    hosted?: DownloaderRecord | null
    charter?: boolean
  } = {},
) {
  let registration: InstanceRegistrationRecord | null = null
  let hosted = options.hosted ?? null
  const state: Omit<CharterSync, 'instanceId'> & { known: boolean } = {
    account: options.account ?? null,
    services: options.services ?? [],
    license: options.license ?? null,
    known: true,
  }
  const charter = {
    generateKey: vi.fn(async () => ({ privateJwk: { kty: 'OKP', crv: 'Ed25519', x: 'x', d: 'd' }, thumbprint: 'tp' })),
    register: vi.fn(async () => {
      state.known = true
      return { instanceId: 'ins_1' }
    }),
    claim: vi.fn(async () => {
      if (!state.known) throw new CharterUnauthorizedError('unknown key')
      if (state.account)
        throw new CharterRefusedError('instance-claimed', 'The instance already belongs to an account.')
      return {
        userCode: 'WDJB-MJHT',
        verificationUri: 'https://charter.test/claim',
        verificationUriComplete: 'https://charter.test/claim?code=WDJB-MJHT',
        expiresIn: 900,
      }
    }),
    sync: vi.fn(async (): Promise<CharterSync> => {
      if (!state.known) throw new CharterUnauthorizedError('unknown key')
      return { instanceId: 'ins_1', account: state.account, services: state.services, license: state.license }
    }),
    attach: vi.fn(async () => ({ attachmentId: 'att_1', status: 'pending' as const })),
  } satisfies Charter
  const deps = {
    licensing:
      options.charter === false
        ? undefined
        : { charter, instanceUrl: 'https://airkino.test', version: '1.0.0', manageUrl: MANAGE_URL },
    instanceRegistrationsRepo: {
      get: async () => registration,
      create: async (input: { id: string; keyThumbprint: string; privateKeyEncrypted: string }) => {
        registration = {
          ...input,
          instanceId: null,
          license: null,
          account: null,
          services: [],
          hostedRefusal: null,
          syncedAt: null,
        }
        return registration
      },
      saveRegistration: async (_id: string, instanceId: string) => {
        if (registration) registration = { ...registration, instanceId }
      },
      saveSync: async (_id: string, input: CharterSync & { now: number }) => {
        if (registration) registration = { ...registration, ...input, syncedAt: input.now }
      },
      saveHostedRefusal: vi.fn(async (_id: string, hostedRefusal: HostedRefusal | null) => {
        if (registration) registration = { ...registration, hostedRefusal }
      }),
    },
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
  return {
    deps: deps as unknown as Deps,
    fakes: deps,
    charter,
    state,
    hosted: () => hosted,
    registration: () => registration,
  }
}

describe('license sync', () => {
  it('registers nowhere and ends hosted download without Charter', async () => {
    const t = setup({ charter: false, hosted: hostedDownloader() })
    expect(await syncLicense(t.deps, SECRET, NOW)).toEqual({ configured: false, services: [] })
    expect(await getLicense(t.deps)).toEqual({ configured: false, services: [] })
    expect(t.fakes.downloadersRepo.revokeHosted).toHaveBeenCalledWith('hosted-1', NOW)
  })

  it('registers a new key anonymously, stores it encrypted, and has no hosted downloader while unclaimed', async () => {
    const t = setup({ license: proLicense })
    expect(await syncLicense(t.deps, SECRET, NOW)).toEqual({
      configured: true,
      manageUrl: MANAGE_URL,
      instanceId: 'ins_1',
      services: [],
      license: { id: 'lic_pro', edition: 'pro', status: 'active', entitlements: ['pro'], limits: {} },
      syncedAt: '2026-12-02T10:00:00.000Z',
    })
    expect(t.registration()?.privateKeyEncrypted).toMatch(/^v1\./u)
    expect(t.registration()?.privateKeyEncrypted).not.toContain('"d"')
    expect(t.charter.register).toHaveBeenCalledOnce()
    expect(t.charter.sync).toHaveBeenCalledWith(expect.anything(), {
      instanceUrl: 'https://airkino.test',
      version: '1.0.0',
    })
    // A license alone grants no cloud service (ADR 0011).
    expect(t.fakes.downloadersRepo.ensureHosted).not.toHaveBeenCalled()
    expect(t.charter.attach).not.toHaveBeenCalled()
  })

  it('provisions the hosted downloader from the account’s services, with no license, and a one-hour join code until a node is bound', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    const synced = await syncLicense(t.deps, SECRET, NOW)
    expect(synced).toMatchObject({
      account: ACCOUNT,
      services: [{ key: 'hosted_download', limits: hostedService.limits }],
    })
    expect(synced.license).toBeUndefined()
    expect(t.fakes.downloadersRepo.issueJoinCode).toHaveBeenCalledWith(
      expect.objectContaining({ downloaderId: 'hosted-1', expiresAt: NOW + 3_600_000 }),
    )
    expect(t.charter.attach).toHaveBeenCalledWith(expect.anything(), SERVICE, {
      instanceUrl: 'https://airkino.test',
      joinUrl: 'https://airkino.test/api/downloaders/joins',
      downloaderId: 'hosted-1',
      joinCode: expect.stringMatching(/^akj_/u),
    })
    expect(t.hosted()?.attachment).toEqual({ attachmentId: 'att_1', status: 'pending' })

    // With a bound node the sync only confirms the attachment, and Charter is not re-registered.
    const node = { publicKey: { kty: 'OKP' as const, crv: 'Ed25519' as const, x: 'n' }, keyThumbprint: 'n' }
    t.fakes.downloadersRepo.ensureHosted.mockResolvedValueOnce(
      hostedDownloader({
        node: {
          ...node,
          nodeName: null,
          agentVersion: null,
          platform: null,
          joinedAt: '2026-12-02T10:00:00Z',
          lastSeenAt: null,
        },
      }),
    )
    await syncLicense(t.deps, SECRET, NOW)
    expect(t.charter.attach).toHaveBeenLastCalledWith(
      expect.anything(),
      SERVICE,
      expect.not.objectContaining({ joinCode: expect.anything() }),
    )
    expect(t.charter.register).toHaveBeenCalledOnce()
  })

  it('enables a disabled hosted downloader before Charter sends a node to it', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService], hosted: hostedDownloader({ enabled: false }) })
    await syncLicense(t.deps, SECRET, NOW)
    const [first, second] = t.fakes.downloadersRepo.provisionHosted.mock.calls
    expect(first?.[1]).toBeNull()
    expect(second?.[1]).toEqual({ attachmentId: 'att_1', status: 'pending' })
    expect(t.fakes.downloadersRepo.provisionHosted.mock.invocationCallOrder[0]).toBeLessThan(
      t.charter.attach.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('ends hosted download when the account’s services no longer list it', async () => {
    const t = setup({ account: ACCOUNT, services: [], license: proLicense, hosted: hostedDownloader() })
    await syncLicense(t.deps, SECRET, NOW)
    expect(t.fakes.downloadersRepo.revokeHosted).toHaveBeenCalledWith('hosted-1', NOW)
    expect(t.fakes.downloaderHub.closeSessions).toHaveBeenCalledWith('hosted-1')
    expect(t.fakes.downloadsRepo.failUnfinished).toHaveBeenCalledWith(
      'hosted-1',
      'entitlement_ended',
      '2026-12-02T10:00:00.000Z',
    )
    expect(t.fakes.streamBuffer.deleteDownload).toHaveBeenCalledWith('download-1')
    expect(t.charter.attach).not.toHaveBeenCalled()
  })

  it('saves a refused attachment as a state, and clears it once the node attaches', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    t.charter.attach.mockRejectedValueOnce(new CharterRefusedError('quota-exhausted', 'used up'))
    const refused = await syncLicense(t.deps, SECRET, NOW)
    expect(refused.hostedRefusal).toBe('quota-exhausted')
    // The downloader stays: Charter aborts the node's tasks itself.
    expect(t.hosted()?.enabled).toBe(true)
    expect(t.fakes.downloadersRepo.revokeHosted).not.toHaveBeenCalled()

    const attached = await syncLicense(t.deps, SECRET, NOW)
    expect(attached.hostedRefusal).toBeUndefined()

    t.charter.attach.mockRejectedValueOnce(new CharterRefusedError('account-required', 'claim it'))
    expect((await syncLicense(t.deps, SECRET, NOW)).hostedRefusal).toBe('account-required')
  })

  it('fails the sync when Charter cannot attach for any other reason', async () => {
    const t = setup({ account: ACCOUNT, services: [hostedService] })
    t.charter.attach.mockRejectedValueOnce(new Error('boom'))
    await expect(syncLicense(t.deps, SECRET, NOW)).rejects.toThrow('boom')
  })

  it('registers again when Charter no longer knows a registered key, but not after a fresh registration', async () => {
    const t = setup()
    await syncLicense(t.deps, SECRET, NOW)
    t.state.known = false
    await syncLicense(t.deps, SECRET, NOW)
    expect(t.charter.register).toHaveBeenCalledTimes(2)
    expect(t.charter.sync).toHaveBeenCalledTimes(3)

    const fresh = setup()
    fresh.charter.sync.mockRejectedValueOnce(new CharterUnauthorizedError('still unknown'))
    await expect(syncLicense(fresh.deps, SECRET, NOW)).rejects.toBeInstanceOf(CharterUnauthorizedError)
    expect(fresh.charter.register).toHaveBeenCalledOnce()
  })
})

describe('claims (ADR 0011)', () => {
  it('registers first, then returns Charter’s code, link and expiry', async () => {
    const t = setup()
    expect(await startClaim(t.deps, SECRET, NOW)).toEqual({
      userCode: 'WDJB-MJHT',
      verificationUri: 'https://charter.test/claim',
      verificationUriComplete: 'https://charter.test/claim?code=WDJB-MJHT',
      expiresAt: '2026-12-02T10:15:00.000Z',
    })
    expect(t.charter.register).toHaveBeenCalledOnce()
    expect(t.charter.claim).toHaveBeenCalledOnce()
  })

  it('registers again and retries when Charter no longer knows the key', async () => {
    const t = setup()
    await syncLicense(t.deps, SECRET, NOW)
    t.state.known = false
    await startClaim(t.deps, SECRET, NOW)
    expect(t.charter.register).toHaveBeenCalledTimes(2)
    expect(t.charter.claim).toHaveBeenCalledTimes(2)
  })

  it('syncs the account it already belongs to, and refuses the claim', async () => {
    const t = setup({ account: ACCOUNT })
    const claim = startClaim(t.deps, SECRET, NOW)
    await expect(claim).rejects.toBeInstanceOf(CharterRefusedError)
    await expect(claim).rejects.toMatchObject({ reason: 'instance-claimed' })
    expect((await getLicense(t.deps)).account).toEqual(ACCOUNT)
  })

  it('cannot claim without Charter', async () => {
    const t = setup({ charter: false })
    await expect(startClaim(t.deps, SECRET, NOW)).rejects.toBeInstanceOf(LicensingUnavailableError)
  })
})
