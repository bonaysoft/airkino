import type { MediaSourceKind } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkMediaSourceHealth,
  createMediaSource,
  deleteMediaSource,
  getAppRuntimeConfig,
  getMediaSourceHealth,
  MUSICBRAINZ_DIRECT_API_BASE,
  resolveMusicTargets,
  resolveSourceTarget,
  TMDB_DIRECT_API_BASE,
  updateMediaSource,
} from './media-sources'
import type { MediaSourceRecord, MetadataCloud, MetadataProviderId } from './ports'

function sourceRecord(overrides: Partial<MediaSourceRecord> = {}): MediaSourceRecord {
  return {
    id: 'media-source-1',
    description: null,
    kind: 'tmdb',
    credentials: { apiKey: 'tmdb-key' },
    options: {},
    enabled: true,
    healthStatus: 'online',
    healthMessage: null,
    healthCheckedAt: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    ...overrides,
  }
}

function cloud(providers: MetadataProviderId[] = ['tmdb', 'musicbrainz']): MetadataCloud {
  return {
    baseUrl: (provider) => `https://metadata.airkino.test/v1/${provider}`,
    providers: async () => providers,
    batch: async () => [],
  }
}

function depsWith(records: Partial<Record<MediaSourceKind, MediaSourceRecord>>, metadataCloud?: MetadataCloud): Deps {
  return {
    mediaSourcesRepo: { findEnabled: async (kind: MediaSourceKind) => records[kind] ?? null },
    metadataCloud,
  } as never as Deps
}

describe('resolveSourceTarget', () => {
  it('fails for TMDB when no source and no cloud are configured', async () => {
    await expect(resolveSourceTarget(depsWith({}), 'tmdb')).rejects.toThrow('The proxy TMDB source is not available.')
  })

  it('reads the TMDB cloud mirror without a source row when AirMeta lists it', async () => {
    await expect(resolveSourceTarget(depsWith({}, cloud()), 'tmdb', 'fr-FR')).resolves.toEqual({
      baseUrl: 'https://metadata.airkino.test/v1/tmdb',
      language: 'fr-FR',
    })
  })

  it('rejects an unlisted proxy with or without a saved source', async () => {
    const saved = sourceRecord({ credentials: {}, options: { connection: 'proxy' } })
    for (const deps of [depsWith({}, cloud([])), depsWith({ tmdb: saved }, cloud([]))]) {
      await expect(resolveSourceTarget(deps, 'tmdb')).rejects.toThrow('The proxy TMDB source is not available.')
      await expect(getAppRuntimeConfig(deps)).resolves.toMatchObject({
        tmdb: { connection: 'proxy', proxyAvailable: false, configured: false },
      })
    }
  })

  it.each([
    ['managed', 'proxy'],
    ['custom', 'direct'],
  ] as const)('reads a legacy %s record as %s', async (mode, connection) => {
    const musicbrainz = sourceRecord({ kind: 'musicbrainz', credentials: {}, options: { mode } })
    await expect(getAppRuntimeConfig(depsWith({ musicbrainz }, cloud()))).resolves.toMatchObject({
      musicbrainz: { connection },
    })
  })

  it("reads in the member's own language, then the instance's default, then the interface language [spec: admin/metadata-member-language]", async () => {
    const members: Record<string, string> = { 'u-own': 'original' }
    const deps = (instanceLanguage: string | null) =>
      ({
        ...depsWith({}, cloud()),
        metadataSettingsRepo: {
          getPreferences: async () => ({ language: instanceLanguage, localizedArtwork: true }),
          getMemberLanguage: async (userId: string) => members[userId] ?? null,
        },
      }) as never as Deps
    await expect(
      resolveSourceTarget(deps('en-US'), 'tmdb', { userId: 'u-own', language: 'zh-CN' }),
    ).resolves.toMatchObject({ language: 'en-US', originalLanguage: true })
    await expect(
      resolveSourceTarget(deps('en-US'), 'tmdb', { userId: 'u-none', language: 'zh-CN' }),
    ).resolves.toMatchObject({ language: 'en-US' })
    await expect(
      resolveSourceTarget(deps(null), 'tmdb', { userId: 'u-none', language: 'zh-CN' }),
    ).resolves.toMatchObject({ language: 'zh-CN' })
    await expect(resolveSourceTarget(deps(null), 'tmdb')).resolves.toMatchObject({ language: 'en-US' })
  })

  it('fails when the proxy connection is selected but no cloud is configured', async () => {
    const proxyRecord = sourceRecord({ credentials: {}, options: { connection: 'proxy' } })
    await expect(resolveSourceTarget(depsWith({ tmdb: proxyRecord }), 'tmdb')).rejects.toThrow(
      'The proxy TMDB source is not available.',
    )
  })

  it('reads the cloud mirror of the provider in the proxy connection', async () => {
    const proxyRecord = sourceRecord({ credentials: {}, options: { connection: 'proxy', language: 'zh-CN' } })
    await expect(resolveSourceTarget(depsWith({ tmdb: proxyRecord }, cloud()), 'tmdb')).resolves.toEqual({
      baseUrl: 'https://metadata.airkino.test/v1/tmdb',
      language: 'zh-CN',
    })
  })

  it('fails when direct connection has no api key', async () => {
    await expect(
      resolveSourceTarget(
        depsWith({ tmdb: sourceRecord({ credentials: {}, options: { connection: 'direct' } }) }),
        'tmdb',
      ),
    ).rejects.toThrow('TMDB API key is missing.')
  })

  it('reads TMDB itself with the admin key in direct connection, even when the cloud mirrors it', async () => {
    const record = sourceRecord({ options: { connection: 'direct', language: 'zh-CN' } })
    expect(await resolveSourceTarget(depsWith({ tmdb: record }, cloud()), 'tmdb')).toEqual({
      baseUrl: TMDB_DIRECT_API_BASE,
      auth: { apiKey: 'tmdb-key' },
      language: 'zh-CN',
    })
  })

  it('resolves language by request > source option > en-US', async () => {
    const record = sourceRecord({ options: { connection: 'direct', language: 'zh-CN' } })
    expect((await resolveSourceTarget(depsWith({ tmdb: record }), 'tmdb', 'fr-FR')).language).toBe('fr-FR')
    expect((await resolveSourceTarget(depsWith({ tmdb: record }), 'tmdb')).language).toBe('zh-CN')
    expect((await resolveSourceTarget(depsWith({ tmdb: sourceRecord() }), 'tmdb')).language).toBe('en-US')
  })

  it('reads MusicBrainz directly without a source or a cloud listing', async () => {
    await expect(resolveMusicTargets(depsWith({}))).resolves.toEqual({
      musicbrainz: { baseUrl: MUSICBRAINZ_DIRECT_API_BASE, language: 'en-US' },
    })
    await expect(resolveMusicTargets(depsWith({}, cloud(['tmdb'])))).resolves.toMatchObject({
      musicbrainz: { baseUrl: MUSICBRAINZ_DIRECT_API_BASE },
    })
  })

  it('reads music through the cloud by default when the cloud mirrors MusicBrainz', async () => {
    await expect(resolveMusicTargets(depsWith({}, cloud()))).resolves.toMatchObject({
      musicbrainz: { baseUrl: 'https://metadata.airkino.test/v1/musicbrainz' },
    })
  })

  it('follows the configured MusicBrainz source connection', async () => {
    const proxy = sourceRecord({ kind: 'musicbrainz', credentials: {}, options: { connection: 'proxy' } })
    await expect(resolveMusicTargets(depsWith({ musicbrainz: proxy }, cloud()))).resolves.toEqual({
      musicbrainz: { baseUrl: 'https://metadata.airkino.test/v1/musicbrainz', language: 'en-US' },
    })
    const own = sourceRecord({ kind: 'musicbrainz', credentials: {}, options: { connection: 'direct' } })
    await expect(resolveMusicTargets(depsWith({ musicbrainz: own }, cloud()))).resolves.toEqual({
      musicbrainz: { baseUrl: MUSICBRAINZ_DIRECT_API_BASE, language: 'en-US' },
    })
  })
})

describe('getAppRuntimeConfig', () => {
  it('exposes novels only when the saved switch has a usable connection', async () => {
    const deps = depsWith({}, cloud())
    const record = { id: 'daosearch' as const, enabled: true, apiKey: null as string | null, updatedAt: null }
    deps.metadataSettingsRepo = { listAddons: async () => [record] } as Deps['metadataSettingsRepo']
    await expect(getAppRuntimeConfig(deps)).resolves.toMatchObject({ novelsEnabled: false })
    deps.metadataCloud = cloud(['daosearch'])
    await expect(getAppRuntimeConfig(deps)).resolves.toMatchObject({ novelsEnabled: true })
    deps.metadataCloud = cloud()
    record.apiKey = 'test-key'
    await expect(getAppRuntimeConfig(deps)).resolves.toMatchObject({ novelsEnabled: true })
    record.enabled = false
    await expect(getAppRuntimeConfig(deps)).resolves.toMatchObject({ novelsEnabled: false })
  })

  it('offers the proxy connection only for providers the cloud lists', async () => {
    await expect(getAppRuntimeConfig(depsWith({}))).resolves.toEqual({
      tmdb: { connection: 'proxy', proxyAvailable: false, configured: false, language: 'en-US' },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
      novelsEnabled: false,
    })
    await expect(getAppRuntimeConfig(depsWith({}, cloud(['tmdb'])))).resolves.toEqual({
      tmdb: { connection: 'proxy', proxyAvailable: true, configured: true, language: 'en-US' },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
      novelsEnabled: false,
    })
    await expect(getAppRuntimeConfig(depsWith({}, cloud(['musicbrainz'])))).resolves.toMatchObject({
      musicbrainz: { connection: 'proxy', proxyAvailable: true, configured: true },
    })
  })

  it('reports direct connection readiness from the enabled records', async () => {
    const tmdb = sourceRecord({ options: { connection: 'direct', language: 'zh-CN' } })
    const musicbrainz = sourceRecord({ kind: 'musicbrainz', credentials: {}, options: { connection: 'direct' } })
    await expect(getAppRuntimeConfig(depsWith({ tmdb, musicbrainz }))).resolves.toEqual({
      tmdb: { connection: 'direct', proxyAvailable: false, configured: true, language: 'zh-CN' },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
      novelsEnabled: false,
    })
  })
})

it('applies media-source create and update mutations with resolved connection', async () => {
  const input = { kind: 'tmdb' as const, credentials: { apiKey: 'key' }, options: {}, enabled: true }
  const created = vi.fn(async () => sourceRecord({ options: { connection: 'direct' } }))
  const updates: unknown[][] = []
  const deletes: unknown[][] = []
  const deps = {
    mediaSourcesRepo: {
      create: created,
      get: async () => sourceRecord(),
      update: async (...args: unknown[]) => {
        updates.push(args)
        return sourceRecord({ options: { connection: 'direct' } })
      },
      delete: async (...args: unknown[]) => {
        deletes.push(args)
        return true
      },
    },
  } as never as Deps

  await expect(createMediaSource(deps, input)).resolves.toMatchObject({ id: 'media-source-1', connection: 'direct' })
  await expect(updateMediaSource(deps, 'media-source-1', input)).resolves.toMatchObject({
    id: 'media-source-1',
    connection: 'direct',
  })
  await expect(deleteMediaSource(deps, 'media-source-1')).resolves.toBe(true)
  expect(updates).toEqual([
    [
      'media-source-1',
      {
        ...input,
        connection: 'direct',
        options: { connection: 'direct' },
        description: sourceRecord().description ?? undefined,
      },
      sourceRecord().updatedAt,
    ],
  ])
  expect(deletes).toEqual([['media-source-1', sourceRecord().updatedAt]])
})

describe('checkMediaSourceHealth', () => {
  function createDeps(
    probe: (target: unknown) => Promise<void>,
    record = sourceRecord(),
    metadataCloud?: MetadataCloud,
  ) {
    return {
      mediaSourcesRepo: {
        get: async () => record,
        setHealth: async (
          _id: string,
          patch: { status: 'online' | 'offline'; message: string; checkedAt: string },
        ) => ({
          ...record,
          healthStatus: patch.status,
          healthMessage: patch.message,
          healthCheckedAt: patch.checkedAt,
        }),
      },
      metadataCloud,
      mediaProvider: { probe },
      musicProvider: { probe },
    } as never as Deps
  }

  it('reports online when the provider probe succeeds', async () => {
    const probe = vi.fn(async () => {})
    const health = await checkMediaSourceHealth(createDeps(probe), 'media-source-1')
    expect(health?.status).toBe('online')
    expect(probe).toHaveBeenCalledWith({
      baseUrl: TMDB_DIRECT_API_BASE,
      auth: { apiKey: 'tmdb-key' },
      language: 'en-US',
    })
  })

  it('probes the cloud mirror of an proxy MusicBrainz source', async () => {
    const probe = vi.fn(async () => {})
    const record = sourceRecord({ kind: 'musicbrainz', credentials: {}, options: { connection: 'proxy' } })
    const health = await checkMediaSourceHealth(createDeps(probe, record, cloud()), 'media-source-1')
    expect(health?.status).toBe('online')
    expect(probe).toHaveBeenCalledWith({ baseUrl: 'https://metadata.airkino.test/v1/musicbrainz', language: 'en-US' })
  })

  it('reports an proxy source offline when no cloud is configured', async () => {
    const probe = vi.fn(async () => {})
    const record = sourceRecord({ credentials: {}, options: { connection: 'proxy' } })
    const health = await checkMediaSourceHealth(createDeps(probe, record), 'media-source-1')
    expect(health).toMatchObject({ status: 'offline' })
    expect(probe).not.toHaveBeenCalled()
  })

  it('reports offline with the probe error message', async () => {
    const health = await checkMediaSourceHealth(
      createDeps(async () => {
        throw new Error('TMDB request failed: 401')
      }),
      'media-source-1',
    )
    expect(health).toMatchObject({ status: 'offline', message: 'TMDB request failed: 401' })
  })
})

it('reads the cached media-source health without a provider call', async () => {
  await expect(
    getMediaSourceHealth(
      { mediaSourcesRepo: { get: async () => sourceRecord({ healthStatus: 'unknown' }) } } as never,
      'media-source-1',
    ),
  ).resolves.toEqual({ status: 'unknown', message: null, checkedAt: null })
  await expect(
    getMediaSourceHealth({ mediaSourcesRepo: { get: async () => null } } as never, 'missing'),
  ).resolves.toBeNull()
})
