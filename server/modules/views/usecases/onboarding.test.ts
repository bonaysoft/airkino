import { HOSTED_DOWNLOADER_KIND } from '@shared/types/acquisition'
import { describe, expect, it } from 'vitest'
import type { Deps } from './deps'
import { getOnboardingStatus } from './onboarding'

interface FixtureInput {
  downloaders?: Array<{ enabled: boolean; kind: string; node: { nodeName: string | null } | null }>
  indexers?: Array<{ enabled: boolean }>
  storages?: Array<{ isEnabled: boolean; healthStatus: 'online' | 'offline' | 'unknown' }> | null
  members?: Array<{ id: string; name: string }>
  mediaSources?: Array<{
    kind: string
    enabled: boolean
    credentials: Record<string, string>
    options: Record<string, string>
  }>
  airmetaProviders?: string[]
}

function makeDeps(input: FixtureInput = {}): Deps {
  const mediaSources = input.mediaSources ?? []
  const providers = input.airmetaProviders ?? []
  return {
    downloadersRepo: {
      list: async () => input.downloaders ?? [],
    },
    indexersRepo: {
      list: async () => input.indexers ?? [],
    },
    storagesRepo:
      input.storages === null
        ? undefined
        : {
            list: async (query: { page: number; pageSize: number }) => {
              expect(query).toEqual({ page: 1, pageSize: 100 })
              return { items: input.storages ?? [] }
            },
          },
    membersRepo: {
      list: async () => input.members ?? [{ id: 'admin-1', name: 'Admin' }],
    },
    mediaSourcesRepo: {
      list: async () => mediaSources,
      findEnabled: async (kind: string) => mediaSources.find((item) => item.enabled && item.kind === kind) ?? null,
    },
    metadataCloud: {
      providers: async () => providers,
      baseUrl: (provider: string) => `https://airmeta.test/api/mirrors/${provider}`,
    },
  } as unknown as Deps
}

describe('getOnboardingStatus', () => {
  it('requires onboarding on a fresh instance with no downloader, indexer, storage, or metadata', async () => {
    const status = await getOnboardingStatus(makeDeps({ storages: null }))
    expect(status).toEqual({
      required: true,
      complete: false,
      steps: {
        downloader: { done: false, hosted: false, selfHostedCount: 0 },
        indexer: { done: false, count: 0 },
        storage: { done: false, count: 0, healthyCount: 0 },
        metadata: { done: false, configuredCount: 0 },
        members: { done: false, count: 1 },
      },
    })
  })

  it('ignores disabled or unjoined downloaders, disabled indexers, disabled storages, and disabled media sources', async () => {
    const status = await getOnboardingStatus(
      makeDeps({
        downloaders: [
          { enabled: false, kind: HOSTED_DOWNLOADER_KIND, node: null },
          { enabled: true, kind: 'agent', node: null },
          { enabled: false, kind: 'agent', node: { nodeName: 'Off' } },
        ],
        indexers: [{ enabled: false }],
        storages: [{ isEnabled: false, healthStatus: 'online' }],
        mediaSources: [{ kind: 'tmdb', enabled: false, credentials: { apiKey: 'k' }, options: {} }],
      }),
    )
    expect(status.required).toBe(true)
    expect(status.complete).toBe(false)
    expect(status.steps.downloader).toEqual({ done: false, hosted: false, selfHostedCount: 0 })
    expect(status.steps.indexer).toEqual({ done: false, count: 0 })
    expect(status.steps.storage).toEqual({ done: false, count: 0, healthyCount: 0 })
    expect(status.steps.metadata).toEqual({ done: false, configuredCount: 0 })
  })

  it('clears required once downloader, indexer, and storage are active, and marks complete when metadata and members are also ready', async () => {
    const partialNoMetadata = await getOnboardingStatus(
      makeDeps({
        downloaders: [{ enabled: true, kind: HOSTED_DOWNLOADER_KIND, node: { nodeName: 'Hosted' } }],
        indexers: [{ enabled: true }],
        storages: [{ isEnabled: true, healthStatus: 'online' }],
        members: [
          { id: 'admin-1', name: 'Admin' },
          { id: 'member-1', name: 'Friend' },
        ],
      }),
    )
    expect(partialNoMetadata.required).toBe(false)
    expect(partialNoMetadata.complete).toBe(false)
    expect(partialNoMetadata.steps.downloader).toEqual({ done: true, hosted: true, selfHostedCount: 0 })
    expect(partialNoMetadata.steps.indexer).toEqual({ done: true, count: 1 })
    expect(partialNoMetadata.steps.metadata).toEqual({ done: false, configuredCount: 0 })

    const partialNoMembers = await getOnboardingStatus(
      makeDeps({
        downloaders: [{ enabled: true, kind: HOSTED_DOWNLOADER_KIND, node: null }],
        indexers: [{ enabled: true }],
        storages: [{ isEnabled: true, healthStatus: 'online' }],
        airmetaProviders: ['tmdb'],
      }),
    )
    expect(partialNoMembers.required).toBe(false)
    expect(partialNoMembers.complete).toBe(false)

    const full = await getOnboardingStatus(
      makeDeps({
        downloaders: [{ enabled: true, kind: 'agent', node: { nodeName: 'Home' } }],
        indexers: [{ enabled: true }],
        storages: [
          { isEnabled: true, healthStatus: 'online' },
          { isEnabled: true, healthStatus: 'online' },
          { isEnabled: true, healthStatus: 'offline' },
        ],
        members: [
          { id: 'admin-1', name: 'Admin' },
          { id: 'member-1', name: 'Friend' },
        ],
        airmetaProviders: ['tmdb'],
        mediaSources: [{ kind: 'fanart', enabled: true, credentials: { apiKey: 'f' }, options: {} }],
      }),
    )
    expect(full.required).toBe(false)
    expect(full.complete).toBe(true)
    expect(full.steps.downloader).toEqual({ done: true, hosted: false, selfHostedCount: 1 })
    expect(full.steps.storage).toEqual({ done: true, count: 3, healthyCount: 2 })
    expect(full.steps.metadata).toEqual({ done: true, configuredCount: 2 })
    expect(full.steps.members).toEqual({ done: true, count: 2 })
  })

  it('still requires onboarding and is not complete when any of downloader, indexer, or storage is missing', async () => {
    const missingIndexer = await getOnboardingStatus(
      makeDeps({
        downloaders: [{ enabled: true, kind: HOSTED_DOWNLOADER_KIND, node: null }],
        storages: [{ isEnabled: true, healthStatus: 'online' }],
        airmetaProviders: ['tmdb'],
        members: [
          { id: 'admin-1', name: 'Admin' },
          { id: 'member-1', name: 'Friend' },
        ],
      }),
    )
    expect(missingIndexer.required).toBe(true)
    expect(missingIndexer.complete).toBe(false)

    const missingDownloader = await getOnboardingStatus(
      makeDeps({
        indexers: [{ enabled: true }],
        storages: [{ isEnabled: true, healthStatus: 'online' }],
        airmetaProviders: ['tmdb'],
        members: [
          { id: 'admin-1', name: 'Admin' },
          { id: 'member-1', name: 'Friend' },
        ],
      }),
    )
    expect(missingDownloader.required).toBe(true)
    expect(missingDownloader.complete).toBe(false)

    const missingStorage = await getOnboardingStatus(
      makeDeps({
        downloaders: [{ enabled: true, kind: HOSTED_DOWNLOADER_KIND, node: null }],
        indexers: [{ enabled: true }],
        airmetaProviders: ['tmdb'],
        members: [
          { id: 'admin-1', name: 'Admin' },
          { id: 'member-1', name: 'Friend' },
        ],
      }),
    )
    expect(missingStorage.required).toBe(true)
    expect(missingStorage.complete).toBe(false)
  })
})
