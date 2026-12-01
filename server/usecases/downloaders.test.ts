import type { CreateDownloadInput } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  authenticateDownloaderSession,
  checkDownloaderHealth,
  deleteDownloader,
  getDownloader,
  getDownloaderChoice,
  issueDownloaderToken,
  listDownloaderChoices,
  listDownloaders,
  submitDownload,
  updateDownloader,
} from './downloaders'
import type { ConnectorHealthPatch, DownloaderRecord, IndexerRecord, ResolvedDownloadSource } from './ports'

const downloader: DownloaderRecord = {
  id: 'dl-1',
  description: 'ZPan',
  kind: 'zpan',
  config: { endpoint: 'http://zpan.local', credentials: {}, options: {} },
  enabled: true,
  healthStatus: 'online',
  healthMessage: null,
  healthCheckedAt: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

const indexer: IndexerRecord = {
  id: 'idx-1',
  description: 'Prowlarr',
  kind: 'prowlarr',
  config: { endpoint: 'http://prowlarr.local', credentials: { apiKey: 'k' }, options: {} },
  enabled: true,
  healthStatus: 'online',
  healthMessage: null,
  healthCheckedAt: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

const magnetInput: CreateDownloadInput = {
  downloaderId: 'dl-1',
  uri: 'magnet:?xt=urn:btih:abc',
  sourceType: 'magnet',
}

const torrentUrlInput: CreateDownloadInput = {
  downloaderId: 'dl-1',
  uri: 'http://prowlarr.local/1/download?link=abc',
  sourceType: 'torrent_url',
}

const httpInput: CreateDownloadInput = {
  downloaderId: 'dl-1',
  uri: 'https://airkino.test/api/music/tracks/track-1/content?key=temporary',
  sourceType: 'http',
}

it('keeps saved credentials private and applies nested Merge Patch without dropping sibling keys', async () => {
  let current = {
    ...downloader,
    config: {
      ...downloader.config,
      credentials: { username: 'owner', password: 'old-secret' },
      options: { dir: '/media', other: 'keep' },
    },
  } as DownloaderRecord
  const deps = {
    downloadersRepo: {
      get: async () => current,
      update: async (_id: string, input: { credentials: Record<string, string>; options: Record<string, string> }) => {
        current = { ...current, config: { ...current.config, credentials: input.credentials, options: input.options } }
        return current
      },
    },
    downloaderGateways: { zpan: { supportedSourceTypes: ['http'] } },
  } as unknown as Deps
  const detail = await getDownloader(deps, current.id)
  expect(detail).not.toHaveProperty('credentials')
  expect(JSON.stringify(detail)).not.toContain('old-secret')
  expect(detail?.configuredCredentials).toEqual(['password', 'username'])
  await updateDownloader(deps, current.id, { credentials: { password: 'new-secret' }, options: { dir: null } })
  expect(current.config.credentials).toEqual({ username: 'owner', password: 'new-secret' })
  expect(current.config.options).toEqual({ other: 'keep' })
  await updateDownloader(deps, current.id, { credentials: null })
  expect(current.config.credentials).toEqual({})
})

it('applies downloader mutations against the latest record', async () => {
  const update = vi.fn(async () => downloader)
  const remove = vi.fn(async () => true)
  const deps = {
    downloadersRepo: { get: async () => downloader, update, delete: remove },
    downloaderGateways: { zpan: { supportedSourceTypes: ['magnet'] } },
  } as never as Deps
  const input = { kind: 'zpan' as const, endpoint: 'https://zpan.test', credentials: {}, options: {}, enabled: true }

  await expect(updateDownloader(deps, 'dl-1', input)).resolves.toMatchObject({ id: 'dl-1' })
  await expect(deleteDownloader(deps, 'dl-1')).resolves.toBe(true)
  expect(update).toHaveBeenCalledWith('dl-1', { ...input, description: 'ZPan' }, downloader.updatedAt)
  expect(remove).toHaveBeenCalledWith('dl-1', downloader.updatedAt)
})

it('shows administrators every downloader and other users only enabled choices without connection details', async () => {
  const disabled = { ...downloader, id: 'dl-2', enabled: false }
  const deps = {
    downloadersRepo: {
      list: async () => [downloader, disabled],
      listEnabled: async () => [downloader],
      getEnabled: async (id: string) => (id === downloader.id ? downloader : null),
    },
    downloaderGateways: { zpan: { supportedSourceTypes: ['magnet', 'http'] } },
  } as never as Deps
  const choice = {
    id: 'dl-1',
    description: 'ZPan',
    kind: 'zpan',
    supportedSourceTypes: ['magnet', 'http'],
    enabled: true,
    healthStatus: 'online',
  }

  expect((await listDownloaders(deps)).map((item) => [item.id, item.endpoint])).toEqual([
    ['dl-1', 'http://zpan.local'],
    ['dl-2', 'http://zpan.local'],
  ])
  await expect(listDownloaderChoices(deps)).resolves.toEqual([choice])
  await expect(getDownloaderChoice(deps, 'dl-1')).resolves.toEqual(choice)
  await expect(getDownloaderChoice(deps, 'dl-2')).resolves.toBeNull()
})

function createSubmitDeps(options: {
  matches?: boolean
  resolved?: ResolvedDownloadSource | null
  resolveError?: Error
  indexers?: IndexerRecord[]
}) {
  const submit = vi.fn(async () => ({ externalTaskId: null }))
  const deps = {
    downloadersRepo: {
      getEnabled: async (id: string) => (id === downloader.id ? downloader : null),
    },
    indexersRepo: {
      listEnabled: async () => options.indexers ?? [indexer],
    },
    downloaderGateways: {
      zpan: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'], submit, probe: async () => {} },
    },
    indexerGateways: {
      prowlarr: {
        matchesDownloadUrl: () => options.matches ?? false,
        resolveDownloadSource: async () => {
          if (options.resolveError) throw options.resolveError
          return options.resolved ?? null
        },
      },
    },
  }
  return { deps: deps as never as Deps, submit }
}

describe('submitDownload', () => {
  it('fails when the downloader is missing or disabled', async () => {
    const { deps } = createSubmitDeps({})

    await expect(submitDownload(deps, { ...magnetInput, downloaderId: 'other' })).rejects.toThrow(
      'Downloader is not available.',
    )
  })

  it('submits magnet input untouched without consulting indexers', async () => {
    const { deps, submit } = createSubmitDeps({ matches: true, resolved: { uri: 'x', sourceType: 'magnet' } })

    const result = await submitDownload(deps, magnetInput)

    expect(result).toEqual({ downloaderId: 'dl-1', status: 'submitted', externalTaskId: null })
    expect(submit).toHaveBeenCalledWith(downloader.config, magnetInput)
  })

  it('submits HTTP files directly to a compatible downloader', async () => {
    const { deps, submit } = createSubmitDeps({})

    await submitDownload(deps, httpInput)

    expect(submit).toHaveBeenCalledWith(downloader.config, httpInput)
  })

  it('rejects HTTP files for torrent-only downloaders', async () => {
    const torrentDownloader = { ...downloader, kind: 'qbittorrent' as const }
    const deps = {
      downloadersRepo: { getEnabled: async () => torrentDownloader },
      downloaderGateways: {
        qbittorrent: { supportedSourceTypes: ['magnet', 'torrent_url'], submit: vi.fn(), probe: async () => {} },
      },
    } as never as Deps

    await expect(submitDownload(deps, httpInput)).rejects.toThrow('qbittorrent does not support HTTP file downloads.')
  })

  it('submits the original torrent url when no indexer serves it', async () => {
    const { deps, submit } = createSubmitDeps({ matches: false })

    await submitDownload(deps, torrentUrlInput)

    expect(submit).toHaveBeenCalledWith(downloader.config, torrentUrlInput)
  })

  it('replaces the source with the resolved one from a matching indexer', async () => {
    const { deps, submit } = createSubmitDeps({
      matches: true,
      resolved: { uri: 'magnet:?xt=urn:btih:resolved', sourceType: 'magnet' },
    })

    await submitDownload(deps, torrentUrlInput)

    expect(submit).toHaveBeenCalledWith(downloader.config, {
      ...torrentUrlInput,
      uri: 'magnet:?xt=urn:btih:resolved',
      sourceType: 'magnet',
    })
  })

  it('fails when matching indexers exist but none can resolve the url', async () => {
    const { deps, submit } = createSubmitDeps({ matches: true, resolved: null })

    await expect(submitDownload(deps, torrentUrlInput)).rejects.toThrow('Prowlarr download URL could not be resolved.')
    expect(submit).not.toHaveBeenCalled()
  })

  it('preserves the concrete indexer resolution error', async () => {
    const { deps, submit } = createSubmitDeps({
      matches: true,
      resolveError: new Error('Prowlarr download URL returned HTTP 401 Unauthorized.'),
    })

    await expect(submitDownload(deps, torrentUrlInput)).rejects.toThrow(
      'Prowlarr download URL returned HTTP 401 Unauthorized.',
    )
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('checkDownloaderHealth', () => {
  function createHealthDeps(probe: () => Promise<void>) {
    const patches: ConnectorHealthPatch[] = []
    const deps = {
      downloadersRepo: {
        get: async () => downloader,
        setHealth: async (_id: string, patch: ConnectorHealthPatch) => {
          patches.push(patch)
          return {
            ...downloader,
            healthStatus: patch.status,
            healthMessage: patch.message,
            healthCheckedAt: patch.checkedAt,
          }
        },
      },
      downloaderGateways: {
        zpan: {
          supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
          submit: async () => ({ externalTaskId: null }),
          probe,
        },
      },
    }
    return { deps: deps as never as Deps, patches }
  }

  it('persists online status when the probe succeeds', async () => {
    const { deps, patches } = createHealthDeps(async () => {})

    const health = await checkDownloaderHealth(deps, 'dl-1')

    expect(health?.status).toBe('online')
    expect(patches[0]).toMatchObject({ status: 'online', message: 'Connection check succeeded.' })
  })

  it('persists offline status with the probe error message', async () => {
    const { deps, patches } = createHealthDeps(async () => {
      throw new Error('connect ECONNREFUSED')
    })

    const health = await checkDownloaderHealth(deps, 'dl-1')

    expect(health?.status).toBe('offline')
    expect(patches[0]).toMatchObject({ status: 'offline', message: 'connect ECONNREFUSED' })
  })
})

describe('airkino_agent tokens, session authentication, and hub health', () => {
  it('issues tokens only for airkino_agent downloaders', async () => {
    const deps = { downloadersRepo: { get: async () => downloader } } as never as Deps
    await expect(issueDownloaderToken(deps, downloader.id, 'https://airkino.test')).rejects.toThrow(
      'Tokens can only be issued for airkino_agent downloaders.',
    )
  })

  it('issues a one-time agent token, authenticates sessions, and probes hub health', async () => {
    let record: DownloaderRecord = {
      ...downloader,
      kind: 'airkino_agent',
      config: { endpoint: '', credentials: {}, options: {} },
    }
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce({
        online: true,
        connectionCount: 1,
        connectedAt: '2026-11-30T00:00:00.000Z',
        lastSeenAt: '2026-11-30T00:00:00.000Z',
        agentVersion: '1.0.0',
      })
      .mockResolvedValueOnce({
        online: false,
        connectionCount: 0,
        connectedAt: null,
        lastSeenAt: null,
        agentVersion: null,
      })
      .mockRejectedValueOnce(new Error('hub unavailable'))

    const deps = {
      downloadersRepo: {
        get: async (id: string) => (id === record.id ? record : null),
        update: async (
          id: string,
          input: DownloaderRecord['config'] & {
            description?: string
            kind: DownloaderRecord['kind']
            enabled: boolean
          },
          expectedUpdatedAt: string,
        ) => {
          if (id !== record.id || expectedUpdatedAt !== record.updatedAt) return null
          record = {
            ...record,
            config: { endpoint: input.endpoint, credentials: input.credentials, options: input.options },
            updatedAt: '2026-11-30T00:01:00.000Z',
          }
          return record
        },
        setHealth: async (_id: string, patch: ConnectorHealthPatch) => {
          record = {
            ...record,
            healthStatus: patch.status,
            healthMessage: patch.message,
            healthCheckedAt: patch.checkedAt,
          }
          return record
        },
      },
      downloaderHub: { getStatus },
    } as never as Deps

    const issued = await issueDownloaderToken(deps, record.id, 'https://airkino.test')
    expect(issued.token).toMatch(/^airkino_agt_/u)
    expect(issued.tokenPrefix).toBe(issued.token.slice(0, 'airkino_agt_'.length + 6))
    expect(issued.sessionUrl).toBe(`wss://airkino.test/api/downloaders/${record.id}/session`)

    await expect(authenticateDownloaderSession(deps, record.id, issued.token)).resolves.toEqual({
      downloaderId: record.id,
    })
    await expect(authenticateDownloaderSession(deps, record.id, 'wrong-token')).resolves.toBeNull()
    await expect(authenticateDownloaderSession(deps, record.id, '   ')).resolves.toBeNull()

    expect(await checkDownloaderHealth(deps, record.id)).toMatchObject({
      status: 'online',
      message: 'Agent connected (1.0.0).',
    })
    expect(await checkDownloaderHealth(deps, record.id)).toMatchObject({
      status: 'offline',
      message: 'No agent connected.',
    })
    expect(await checkDownloaderHealth(deps, record.id)).toMatchObject({
      status: 'offline',
      message: 'hub unavailable',
    })

    const noHubDeps = { ...deps, downloaderHub: undefined } as never as Deps
    expect(await checkDownloaderHealth(noHubDeps, record.id)).toMatchObject({
      status: 'offline',
      message: 'Downloader hub is not configured.',
    })
  })
})
