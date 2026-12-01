import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkMediaSourceHealth,
  createMediaSource,
  deleteMediaSource,
  getActiveTmdbSource,
  getAppRuntimeConfig,
  getMediaSourceHealth,
  TMDB_DIRECT_API_BASE,
  updateMediaSource,
} from './media-sources'
import type { MediaSourceRecord } from './ports'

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

describe('getActiveTmdbSource', () => {
  function depsWith(record: MediaSourceRecord | null, tmdbManagedBaseUrl?: string): Deps {
    return {
      mediaSourcesRepo: { findEnabled: async () => record },
      tmdbManagedBaseUrl,
    } as never as Deps
  }

  it('fails when no source is configured and no managed endpoint exists', async () => {
    await expect(getActiveTmdbSource(depsWith(null))).rejects.toThrow('TMDB media source is not configured.')
  })

  it('defaults to managed mode when no source row exists and managed endpoint is configured', async () => {
    await expect(getActiveTmdbSource(depsWith(null, 'https://cloud.airkino.test/tmdb/3'), 'en-US')).resolves.toEqual({
      mode: 'managed',
      baseUrl: 'https://cloud.airkino.test/tmdb/3',
      language: 'en-US',
    })
  })

  it('fails when a managed source is selected without a configured managed endpoint', async () => {
    const managedRecord = sourceRecord({ credentials: {}, options: { mode: 'managed' } })
    await expect(getActiveTmdbSource(depsWith(managedRecord))).rejects.toThrow(
      'Managed TMDB source is not available yet.',
    )
  })

  it('uses the managed endpoint when managed mode is active and configured', async () => {
    const managedRecord = sourceRecord({ credentials: {}, options: { mode: 'managed', language: 'en-US' } })
    await expect(getActiveTmdbSource(depsWith(managedRecord, 'https://cloud.airkino.test/tmdb/3'))).resolves.toEqual({
      mode: 'managed',
      baseUrl: 'https://cloud.airkino.test/tmdb/3',
      language: 'en-US',
    })
  })

  it('fails when custom mode has no api key', async () => {
    await expect(
      getActiveTmdbSource(depsWith(sourceRecord({ credentials: {}, options: { mode: 'custom' } }))),
    ).rejects.toThrow('TMDB API key is missing.')
  })

  it('resolves language by request > source option > default in custom mode', async () => {
    const record = sourceRecord({ options: { mode: 'custom', language: 'en-US' } })

    expect(await getActiveTmdbSource(depsWith(record), 'fr-FR')).toEqual({
      mode: 'custom',
      baseUrl: TMDB_DIRECT_API_BASE,
      apiKey: 'tmdb-key',
      language: 'fr-FR',
    })
    expect(await getActiveTmdbSource(depsWith(record))).toEqual({
      mode: 'custom',
      baseUrl: TMDB_DIRECT_API_BASE,
      apiKey: 'tmdb-key',
      language: 'en-US',
    })
    expect(await getActiveTmdbSource(depsWith(sourceRecord()))).toEqual({
      mode: 'custom',
      baseUrl: TMDB_DIRECT_API_BASE,
      apiKey: 'tmdb-key',
      language: 'zh-CN',
    })
  })
})

describe('getAppRuntimeConfig', () => {
  it('reports managed mode and availability when no TMDB source exists', async () => {
    await expect(
      getAppRuntimeConfig({ mediaSourcesRepo: { findEnabled: async () => null } } as never as Deps),
    ).resolves.toEqual({
      tmdb: {
        mode: 'managed',
        managedAvailable: false,
        configured: false,
        language: 'zh-CN',
      },
    })

    await expect(
      getAppRuntimeConfig({
        mediaSourcesRepo: { findEnabled: async () => null },
        tmdbManagedBaseUrl: 'https://cloud.airkino.test/tmdb/3',
      } as never as Deps),
    ).resolves.toEqual({
      tmdb: {
        mode: 'managed',
        managedAvailable: true,
        configured: true,
        language: 'zh-CN',
      },
    })
  })

  it('reports custom mode readiness from the enabled TMDB record', async () => {
    const record = sourceRecord({ options: { mode: 'custom', language: 'en-US' } })
    await expect(
      getAppRuntimeConfig({ mediaSourcesRepo: { findEnabled: async () => record } } as never as Deps),
    ).resolves.toEqual({
      tmdb: {
        mode: 'custom',
        managedAvailable: false,
        configured: true,
        language: 'en-US',
      },
    })
  })
})

it('applies media-source create and update mutations with resolved mode', async () => {
  const input = { kind: 'tmdb' as const, credentials: { apiKey: 'key' }, options: {}, enabled: true }
  const created = vi.fn(async () => sourceRecord({ options: { mode: 'custom' } }))
  const updates: unknown[][] = []
  const deletes: unknown[][] = []
  const deps = {
    mediaSourcesRepo: {
      create: created,
      get: async () => sourceRecord(),
      update: async (...args: unknown[]) => {
        updates.push(args)
        return sourceRecord({ options: { mode: 'custom' } })
      },
      delete: async (...args: unknown[]) => {
        deletes.push(args)
        return true
      },
    },
  } as never as Deps

  await expect(createMediaSource(deps, input)).resolves.toMatchObject({ id: 'media-source-1', mode: 'custom' })
  await expect(updateMediaSource(deps, 'media-source-1', input)).resolves.toMatchObject({
    id: 'media-source-1',
    mode: 'custom',
  })
  await expect(deleteMediaSource(deps, 'media-source-1')).resolves.toBe(true)
  expect(updates).toEqual([
    [
      'media-source-1',
      {
        ...input,
        mode: 'custom',
        options: { mode: 'custom' },
        description: sourceRecord().description ?? undefined,
      },
      sourceRecord().updatedAt,
    ],
  ])
  expect(deletes).toEqual([['media-source-1', sourceRecord().updatedAt]])
})

describe('checkMediaSourceHealth', () => {
  function createDeps(probe: (target: unknown) => Promise<void>, record = sourceRecord(), tmdbManagedBaseUrl?: string) {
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
      tmdbManagedBaseUrl,
      mediaProvider: { probe },
    } as never as Deps
  }

  it('reports online when the provider probe succeeds', async () => {
    const probe = vi.fn(async () => {})
    const health = await checkMediaSourceHealth(createDeps(probe), 'media-source-1')
    expect(health?.status).toBe('online')
    expect(probe).toHaveBeenCalledWith({
      mode: 'custom',
      baseUrl: TMDB_DIRECT_API_BASE,
      apiKey: 'tmdb-key',
    })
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
