import type { HostedRefusal } from '@shared/types'
import { BUILTIN_KNABEN_INDEXER_ID, HOSTED_DOWNLOADER_KIND } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { createDownloader } from './downloaders'
import {
  assertProFeature,
  assertWithinLimit,
  getEditionSummary,
  meterHostedTraffic,
  ProRequiredError,
} from './editions'
import { addImportList } from './import-lists'
import { createIndexer, updateIndexer } from './indexers'
import { updateMember } from './members'
import { createNotificationChannel } from './notifications'
import type { CharterAccount, CharterLicense, CharterService, HostedUsageRecord } from './ports'
import { getFulfilmentRules, saveFulfilmentRules } from './request-fulfilment'
import { createStorage } from './storages'
import { updateSubtitlePreferences } from './subtitles'

const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const SECRET = 'editions-usecase-test-secret-0123456789'

const proLicense: CharterLicense = {
  id: 'lic_pro',
  edition: 'pro',
  status: 'active',
  entitlements: ['pro'],
  limits: {},
}

const ACCOUNT: CharterAccount = { id: 'acc_1', name: 'Saltbo' }
const hostedService: CharterService = {
  key: 'hosted_download',
  endpoint: 'https://charter.test/v1/hosted-download',
  limits: { 'hosted_download.bytes_per_month': 300 * 1024 ** 3, 'hosted_download.concurrent_tasks': 3 },
}

function setup(
  options: {
    license?: CharterLicense | null
    account?: CharterAccount | null
    services?: CharterService[]
    hostedRefusal?: HostedRefusal | null
    charter?: boolean
  } = {},
) {
  const usage = new Map<string, HostedUsageRecord>()
  const downloaders = [
    { id: 'node-1', kind: 'airkino_agent', description: 'NAS', node: { nodeName: 'nas' } },
    { id: 'hosted', kind: HOSTED_DOWNLOADER_KIND, description: 'Hosted download', node: null },
  ]
  const indexers = [
    { id: BUILTIN_KNABEN_INDEXER_ID, kind: 'knaben', description: null },
    { id: 'prowlarr', kind: 'prowlarr', description: 'Prowlarr', config: { credentials: {}, options: {} } },
  ]
  const members = ['saltbo', 'mum', 'lin', 'jie', 'dad'].map((name) => ({ id: name, name, email: `${name}@x.test` }))
  const deps = {
    licensing:
      options.charter === false
        ? undefined
        : { charter: {}, instanceUrl: 'https://a.test', version: '1', manageUrl: 'https://charter.test/instances' },
    instanceRegistrationsRepo: {
      get: async () => ({
        license: options.license ?? null,
        account: options.account ?? null,
        services: options.services ?? [],
        hostedRefusal: options.hostedRefusal ?? null,
        syncedAt: NOW,
      }),
    },
    storagesRepo: {
      list: async () => ({ items: [{ name: 'Google Drive' }], total: 1 }),
      create: vi.fn(),
    },
    downloadersRepo: {
      list: async () => downloaders,
      get: async (id: string) => downloaders.find((item) => item.id === id) ?? null,
      create: vi.fn(),
    },
    membersRepo: {
      list: async () => members,
      get: async (id: string) => members.find((item) => item.id === id) ?? null,
    },
    indexersRepo: {
      list: async () => indexers,
      get: async (id: string) => ({ ...indexers.find((item) => item.id === id), updatedAt: 'u', config: {} }),
      create: vi.fn(),
      update: vi.fn(async (id: string) => ({ ...indexers.find((item) => item.id === id), config: {} })),
    },
    notificationsRepo: {
      listChannels: async () => [{ id: 'tg', label: 'Telegram' }],
      saveChannel: vi.fn(),
    },
    requestPoliciesRepo: {
      get: async () => ({ autoApprove: false, weeklyQuotas: { movie: null, tv: null, music: null, book: null } }),
      update: vi.fn(),
    },
    fulfilmentRulesRepo: { get: async () => null, put: vi.fn() },
    subtitleSettingsRepo: {
      getPreferences: async () => ({
        primaryLanguage: 'zh-Hans',
        fallbackLanguage: null,
        translation: { enabled: false, baseUrl: 'https://llm.test', keyEncrypted: 'v1.x', model: 'm', keyHint: null },
      }),
      savePreferences: vi.fn(),
    },
    importListsRepo: { listAll: async () => [] as Array<{ title: string }> },
    hostedUsageRepo: {
      get: async (period: string) => usage.get(period) ?? { period, downloadedBytes: 0, uploadedBytes: 0 },
      add: vi.fn(async (period: string, input: { downloadedBytes: number; uploadedBytes: number }) => {
        const current = usage.get(period) ?? { period, downloadedBytes: 0, uploadedBytes: 0 }
        usage.set(period, {
          period,
          downloadedBytes: current.downloadedBytes + input.downloadedBytes,
          uploadedBytes: current.uploadedBytes + input.uploadedBytes,
        })
      }),
    },
  }
  return { deps: deps as unknown as Deps, fakes: deps, usage }
}

const proRequired = (requirement: object) =>
  expect.objectContaining({ name: 'ProRequiredError', requirement: expect.objectContaining(requirement) })

describe('Community limits [spec: editions/community-limit]', () => {
  it('refuses one more storage, node, member, indexer or channel past the limit', async () => {
    const { deps, fakes } = setup()
    await expect(createStorage(deps, SECRET, { name: 'B', kind: 'zpan' } as never)).rejects.toEqual(
      proRequired({ limit: 'storages' }),
    )
    await expect(createDownloader(deps, { kind: 'airkino_agent' } as never)).rejects.toEqual(
      proRequired({ limit: 'downloadNodes' }),
    )
    await expect(createIndexer(deps, { kind: 'torznab' } as never)).rejects.toEqual(proRequired({ limit: 'indexers' }))
    await expect(
      createNotificationChannel(deps, { kind: 'ntfy', label: 'n', config: {}, language: 'en-US' } as never),
    ).rejects.toEqual(proRequired({ limit: 'notificationChannels' }))
    await expect(assertWithinLimit(deps, 'members')).rejects.toBeInstanceOf(ProRequiredError)
    expect(fakes.storagesRepo.create).not.toHaveBeenCalled()
    expect(fakes.downloadersRepo.create).not.toHaveBeenCalled()
    expect(fakes.indexersRepo.create).not.toHaveBeenCalled()
    expect(fakes.notificationsRepo.saveChannel).not.toHaveBeenCalled()
  })

  it('does not count the hosted downloader or the built-in Knaben, and synced lists start empty', async () => {
    const { deps } = setup()
    const summary = await getEditionSummary(deps, {}, NOW)
    expect(Object.fromEntries(summary.usage.map((item) => [item.limit, [item.used, item.max]]))).toEqual({
      storages: [1, 1],
      downloadNodes: [1, 1],
      members: [5, 5],
      indexers: [1, 1],
      notificationChannels: [1, 1],
      listLinks: [0, 1],
    })
    expect(summary.usage.find((item) => item.limit === 'downloadNodes')?.names).toEqual(['nas'])
    expect(summary.usage.find((item) => item.limit === 'indexers')?.names).toEqual(['Prowlarr'])
    await expect(assertWithinLimit(deps, 'listLinks')).resolves.toBeUndefined()
  })

  it('refuses following a second list link across the library', async () => {
    const { deps } = setup()
    const create = vi.fn()
    const withList = {
      ...deps,
      importListsRepo: { listAll: async () => [{ title: 'Letterboxd · 2020s' }], create },
    } as unknown as Deps
    await expect(
      addImportList(withList, 'mum', {
        url: 'https://letterboxd.com/dave/list/official-top-250-narrative-feature-films/',
        frequency: 'daily',
        policy: 'save',
      } as never),
    ).rejects.toEqual(proRequired({ limit: 'listLinks' }))
    expect(create).not.toHaveBeenCalled()
  })

  it('keeps existing items working: an indexer at the limit can still be changed', async () => {
    const { deps, fakes } = setup()
    await updateIndexer(deps, 'prowlarr', { enabled: false })
    expect(fakes.indexersRepo.update).toHaveBeenCalled()
  })

  it('lets Pro add past every limit', async () => {
    const { deps, fakes } = setup({ license: proLicense })
    for (const limit of ['storages', 'downloadNodes', 'members', 'indexers', 'notificationChannels'] as const) {
      await expect(assertWithinLimit(deps, limit)).resolves.toBeUndefined()
    }
    await createDownloader(deps, { kind: 'airkino_agent' } as never).catch(() => undefined)
    expect(fakes.downloadersRepo.create).toHaveBeenCalled()
  })

  it('stays Pro without Charter, and is Community with a licence that only grants hosted download', async () => {
    // Pro is perpetual: a synced Pro licence keeps counting when Charter is unset or unreachable.
    expect((await getEditionSummary(setup({ license: proLicense, charter: false }).deps)).edition).toBe('pro')
    expect((await getEditionSummary(setup({ charter: false }).deps)).edition).toBe('community')
    const hostedOnly = { ...proLicense, entitlements: ['hosted_download'] }
    expect((await getEditionSummary(setup({ license: hostedOnly }).deps)).edition).toBe('community')
    expect((await getEditionSummary(setup({ license: { ...proLicense, status: 'expired' } }).deps)).edition).toBe(
      'community',
    )
  })
})

describe('Pro-only features [spec: editions/pro-features]', () => {
  it('refuses weekly quotas, automatic upgrades and machine translation on Community', async () => {
    const { deps, fakes } = setup()
    await expect(updateMember(deps, 'saltbo', 'mum', { weeklyQuotas: { movie: 3 } }, NOW)).rejects.toEqual(
      proRequired({ feature: 'weeklyQuotas' }),
    )
    const rules = await getFulfilmentRules(deps)
    await expect(saveFulfilmentRules(deps, { ...rules, video: { ...rules.video, upgrade: true } })).rejects.toEqual(
      proRequired({ feature: 'autoUpgrade' }),
    )
    await expect(updateSubtitlePreferences(deps, SECRET, { translation: { enabled: true } })).rejects.toEqual(
      proRequired({ feature: 'machineTranslatedSubtitles' }),
    )
    expect(fakes.requestPoliciesRepo.update).not.toHaveBeenCalled()
    expect(fakes.fulfilmentRulesRepo.put).not.toHaveBeenCalled()
    expect(fakes.subtitleSettingsRepo.savePreferences).not.toHaveBeenCalled()
  })

  it('still lets Community lift a quota, turn things off and save other rules', async () => {
    const { deps, fakes } = setup()
    // The member read-back after the change needs repos this test does not fake.
    await updateMember(deps, 'saltbo', 'mum', { weeklyQuotas: { movie: null }, autoApprove: true }, NOW).catch(
      () => undefined,
    )
    expect(fakes.requestPoliciesRepo.update).toHaveBeenCalled()
    const rules = await getFulfilmentRules(deps)
    await saveFulfilmentRules(deps, { ...rules, video: { ...rules.video, minSeeders: 9 } })
    expect(fakes.fulfilmentRulesRepo.put).toHaveBeenCalled()
  })

  it('allows them on Pro', async () => {
    const { deps } = setup({ license: proLicense })
    await expect(assertProFeature(deps, 'weeklyQuotas')).resolves.toBeUndefined()
    await expect(assertProFeature(deps, 'emailInvites')).resolves.toBeUndefined()
  })
})

describe('edition summary [spec: editions/license-page]', () => {
  it('shows the licence details, the account and no limits on Pro', async () => {
    const { deps } = setup({ license: proLicense, account: ACCOUNT })
    const summary = await getEditionSummary(deps, { proPurchaseUrl: 'https://buy.test/pro' }, NOW)
    expect(summary.edition).toBe('pro')
    expect(summary.usage.every((item) => item.max === null)).toBe(true)
    expect(summary.license).toEqual({ id: 'lic_pro', edition: 'pro', syncedAt: '2026-12-02T10:00:00.000Z' })
    expect(summary.account).toEqual(ACCOUNT)
    expect(summary.manageUrl).toBe('https://charter.test/instances')
    expect(summary.proPurchaseUrl).toBe('https://buy.test/pro')
    expect(summary.hostedPurchaseUrl).toBeNull()
  })

  it('has no licence details or account on an unconnected Community instance', async () => {
    const summary = await getEditionSummary(setup().deps, {}, NOW)
    expect(summary).toMatchObject({ edition: 'community', license: null, licensing: true, account: null })
  })

  it('has no account page without Charter', async () => {
    const summary = await getEditionSummary(setup({ charter: false }).deps, {}, NOW)
    expect(summary).toMatchObject({ licensing: false, manageUrl: null })
  })
})

describe('hosted-download metering [spec: editions/hosted-metering]', () => {
  it('adds the growth of downloaded and uploaded bytes on the hosted downloader to this month', async () => {
    const { deps, usage } = setup({ license: proLicense })
    await meterHostedTraffic(
      deps,
      {
        downloaderId: 'hosted',
        previous: { downloadedBytes: 100, storageUploadedBytes: 0 },
        next: { downloadedBytes: 600, storageUploadedBytes: 200 },
      },
      NOW,
    )
    // A repeated or older report adds nothing.
    await meterHostedTraffic(
      deps,
      {
        downloaderId: 'hosted',
        previous: { downloadedBytes: 600, storageUploadedBytes: 200 },
        next: { downloadedBytes: 500, storageUploadedBytes: 200 },
      },
      NOW,
    )
    expect(usage.get('2026-12')).toEqual({ period: '2026-12', downloadedBytes: 500, uploadedBytes: 200 })
  })

  it('does not meter the instance’s own nodes', async () => {
    const { deps, fakes } = setup()
    await meterHostedTraffic(
      deps,
      {
        downloaderId: 'node-1',
        previous: { downloadedBytes: 0, storageUploadedBytes: 0 },
        next: { downloadedBytes: 600, storageUploadedBytes: 0 },
      },
      NOW,
    )
    expect(fakes.hostedUsageRepo.add).not.toHaveBeenCalled()
  })

  it('reports usage against the account’s allowance and concurrent tasks [spec: editions/hosted-usage-card]', async () => {
    const { deps, usage } = setup({ account: ACCOUNT, services: [hostedService], hostedRefusal: 'quota-exhausted' })
    usage.set('2026-12', { period: '2026-12', downloadedBytes: 100 * 1024 ** 3, uploadedBytes: 86 * 1024 ** 3 })
    const { hostedDownload } = await getEditionSummary(deps, {}, NOW)
    expect(hostedDownload).toEqual({
      period: '2026-12',
      resetsAt: '2027-01-01T00:00:00.000Z',
      downloadedBytes: 100 * 1024 ** 3,
      uploadedBytes: 86 * 1024 ** 3,
      usedBytes: 186 * 1024 ** 3,
      available: true,
      allowanceBytes: 300 * 1024 ** 3,
      concurrentTasks: 3,
      refusal: 'quota-exhausted',
    })
  })

  it('reports no allowance while the account may not use hosted download, and none for a missing limit', async () => {
    const none = await getEditionSummary(setup({ license: proLicense }).deps, {}, NOW)
    expect(none.hostedDownload).toMatchObject({ available: false, allowanceBytes: null, concurrentTasks: null })
    const unlimited = await getEditionSummary(
      setup({ account: ACCOUNT, services: [{ ...hostedService, limits: {} }] }).deps,
      {},
      NOW,
    )
    expect(unlimited.hostedDownload).toMatchObject({ available: true, allowanceBytes: null, concurrentTasks: null })
  })
})
