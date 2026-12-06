import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryJobsRepo, createMemorySiteSettings } from '@server/modules/platform'
import { markedTitles, memoryCatalog, memoryMemberState } from '@server/test-support/memory-music'
import { describe, expect, it, vi } from 'vitest'
import {
  ConnectorPolicyUnsupportedError,
  listConnectors,
  saveDoubanConnector,
  syncConnector,
  updateConnector,
} from './connectors'
import type { Deps } from './deps'
import type { ConnectorLoginAttemptRecord, ConnectorRecord, TraktDevicePoll, TraktGateway, TraktLibrary } from './ports'
import { TraktNotConfiguredError } from './trakt'
import { checkTraktLogin, startTraktLogin } from './trakt-login'

const SECRET = 'connector-secret-0123456789abcdef0123456789'
const env = { connectorCredentialsSecret: SECRET } as Env

const emptyLibrary: TraktLibrary = { watchlist: [], watched: [], inProgress: [], lists: [] }

function traktDeps(trakt: Partial<TraktGateway> | null, library: TraktLibrary = emptyLibrary) {
  const attempts = new Map<string, ConnectorLoginAttemptRecord>()
  const connectors = new Map<string, ConnectorRecord>()
  // The catalog knows every title, so marking one reads no card.
  const { catalog } = memoryCatalog()
  catalog.knows = async () => true
  const memberState = memoryMemberState()
  const saved = markedTitles(memberState, 'user-1')
  const syncs: string[] = []
  const jobsRepo = createMemoryJobsRepo()
  const polls: TraktDevicePoll[] = []
  const gateway: TraktGateway = {
    startDeviceLogin: async () => ({
      deviceCode: 'device-secret',
      userCode: 'ABCD1234',
      verificationUrl: 'https://trakt.tv/activate',
      expiresIn: 600,
      interval: 5,
    }),
    pollDeviceLogin: async () => polls.shift() ?? { status: 'pending' },
    refresh: async () => ({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresAt: '2099-01-01T00:00:00.000Z',
    }),
    account: async () => ({ username: 'saltbo', name: 'Saltbo', avatarUrl: null }),
    library: async () => library,
    ...trakt,
  }
  const deps = {
    trakt: trakt === null ? undefined : gateway,
    musicPlatforms: new Map(),
    connectorLoginAttemptsRepo: {
      create: async (record: ConnectorLoginAttemptRecord) => void attempts.set(record.id, record),
      get: async (userId: string, id: string) => {
        const record = attempts.get(id)
        return record?.userId === userId ? record : null
      },
      update: async (_userId: string, id: string, patch: Partial<ConnectorLoginAttemptRecord>) => {
        const next = { ...(attempts.get(id) as ConnectorLoginAttemptRecord), ...patch }
        attempts.set(id, next)
        return next
      },
    },
    connectorsRepo: {
      list: async (userId: string) => [...connectors.values()].filter((item) => item.userId === userId),
      findByKind: async (userId: string, kind: string) =>
        [...connectors.values()].find((item) => item.userId === userId && item.kind === kind) ?? null,
      get: async (userId: string, id: string) => {
        const record = connectors.get(id)
        return record?.userId === userId ? record : null
      },
      save: async (userId: string, kind: string, input: Partial<ConnectorRecord>) => {
        const current = [...connectors.values()].find((item) => item.userId === userId && item.kind === kind)
        const record = {
          ...input,
          id: current?.id ?? `connector-${kind}`,
          userId,
          kind,
          lastSyncedAt: null,
          lastError: null,
          lastResult: null,
          createdAt: 'c',
          updatedAt: 'u',
        } as ConnectorRecord
        connectors.set(record.id, record)
        return record
      },
      updateState: async (_userId: string, id: string, input: Partial<ConnectorRecord>) => {
        const next = {
          ...(connectors.get(id) as ConnectorRecord),
          ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
        }
        connectors.set(id, next)
        return next
      },
      updateCredentials: async (id: string, credentialsEncrypted: string) => {
        connectors.set(id, { ...(connectors.get(id) as ConnectorRecord), credentialsEncrypted })
      },
      markSynced: async () => {},
    },
    jobsRepo,
    jobQueue: {
      send: async (jobId: string) =>
        void syncs.push((jobsRepo.rows.get(jobId)?.payload as { connectorId: string }).connectorId),
    },
    importItemsRepo: {
      count: async () => ({ saved: 3, watched: 4 }),
      list: async () => new Map(),
      upsert: async () => {},
      removeMissing: async () => {},
    },
    libraryCatalog: catalog,
    // Marking a title names its item through the TMDB source, which AirMeta serves.
    mediaSourcesRepo: { findEnabled: async () => null },
    siteSettings: createMemorySiteSettings(),
    metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    memberStateRepo: memberState.repo,
    playStateRepo: memberState.playStates,
  }
  return { deps: deps as never as Deps, attempts, connectors, saved, syncs, polls }
}

describe('connecting Trakt', () => {
  it('refuses to start when the instance has no Trakt app', async () => {
    const { deps } = traktDeps(null)
    await expect(startTraktLogin(deps, env, 'user-1')).rejects.toBeInstanceOf(TraktNotConfiguredError)
  })

  it('shows a code, waits for the member, then saves the connector with encrypted tokens', async () => {
    const { deps, attempts, connectors, syncs, polls } = traktDeps({})
    const login = await startTraktLogin(deps, env, 'user-1')
    expect(login).toMatchObject({
      status: 'pending',
      userCode: 'ABCD1234',
      verificationUrl: 'https://trakt.tv/activate',
      interval: 5,
      connector: null,
    })
    // The device code is stored encrypted and never returned.
    expect(JSON.stringify(login)).not.toContain('device-secret')
    expect(attempts.get(login.id)?.stateEncrypted).not.toContain('device-secret')

    await expect(checkTraktLogin(deps, env, 'user-1', login.id)).resolves.toMatchObject({ status: 'pending' })
    polls.push({ status: 'slow_down' })
    await expect(checkTraktLogin(deps, env, 'user-1', login.id)).resolves.toMatchObject({ interval: 10 })

    polls.push({
      status: 'authorized',
      tokens: { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: '2099-01-01T00:00:00.000Z' },
    })
    const connected = await checkTraktLogin(deps, env, 'user-1', login.id)
    expect(connected).toMatchObject({
      status: 'connected',
      connector: { kind: 'trakt', displayName: 'Saltbo', externalAccountId: 'saltbo', requestPolicy: 'save' },
    })
    expect(JSON.stringify(connected)).not.toContain('access-1')
    const record = connectors.get('connector-trakt') as ConnectorRecord
    expect(record.credentialsEncrypted).not.toContain('access-1')
    await expect(decryptConnectorPayload(SECRET, record.credentialsEncrypted as string)).resolves.toMatchObject({
      accessToken: 'access-1',
    })
    expect(syncs).toEqual(['connector-trakt'])
    // Checking again reads the stored result.
    await expect(checkTraktLogin(deps, env, 'user-1', login.id)).resolves.toMatchObject({ status: 'connected' })
  })

  it('ends a sign-in the member denied or let expire', async () => {
    const { deps, polls, attempts } = traktDeps({})
    const denied = await startTraktLogin(deps, env, 'user-1')
    polls.push({ status: 'denied' })
    await expect(checkTraktLogin(deps, env, 'user-1', denied.id)).resolves.toMatchObject({ status: 'denied' })
    await expect(checkTraktLogin(deps, env, 'user-1', denied.id)).resolves.toMatchObject({ status: 'expired' })

    const late = await startTraktLogin(deps, env, 'user-1')
    attempts.set(late.id, {
      ...(attempts.get(late.id) as ConnectorLoginAttemptRecord),
      expiresAt: '2000-01-01T00:00:00Z',
    })
    await expect(checkTraktLogin(deps, env, 'user-1', late.id)).resolves.toMatchObject({ status: 'expired' })
    await expect(checkTraktLogin(deps, env, 'user-2', late.id)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})

describe('syncing Trakt', () => {
  async function connectedDeps(library: TraktLibrary, expiresAt = '2099-01-01T00:00:00.000Z') {
    const fixture = traktDeps({}, library)
    await fixture.deps.connectorsRepo.save('user-1', 'trakt', {
      externalAccountId: 'saltbo',
      displayName: 'Saltbo',
      avatarUrl: null,
      settings: { requestPolicy: 'save' },
      credentialsEncrypted: await encryptConnectorPayload(SECRET, {
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        expiresAt,
      }),
      status: 'connected',
      enabled: true,
    })
    return fixture
  }

  it('brings the watchlist, lists and history into the library [spec: imports/trakt-sync]', async () => {
    const library: TraktLibrary = {
      watchlist: [{ kind: 'movie', tmdbId: 1, at: '2026-11-01T00:00:00.000Z' }],
      inProgress: [{ kind: 'tv', tmdbId: 2, at: null }],
      lists: [{ name: 'Mine', items: [{ kind: 'movie', tmdbId: 3, at: null }] }],
      watched: [{ kind: 'movie', tmdbId: 4, at: '2026-10-01T00:00:00.000Z' }],
    }
    const { deps, saved } = await connectedDeps(library)
    const result = await syncConnector(deps, env, 'user-1', 'connector-trakt')
    expect(result).toEqual({
      capability: 'library.import',
      scanned: 4,
      imported: 4,
      saved: 3,
      watched: 1,
      unmatched: 0,
      requested: 0,
    })
    expect(saved.get('tmdb:movie:1')).toMatchObject({ savedAt: '2026-11-01T00:00:00.000Z', watchedAt: null })
    expect(saved.get('tmdb:tv:2')?.savedAt).not.toBeNull()
    expect(saved.get('tmdb:movie:4')).toMatchObject({ watchedAt: '2026-10-01T00:00:00.000Z' })
  })

  it('refreshes an expiring token and stores the new one encrypted', async () => {
    const { deps, connectors } = await connectedDeps(emptyLibrary, new Date(Date.now() + 60_000).toISOString())
    const library = vi.spyOn(deps.trakt as TraktGateway, 'library')
    await syncConnector(deps, env, 'user-1', 'connector-trakt')
    expect(library).toHaveBeenCalledWith('access-2')
    const stored = connectors.get('connector-trakt')?.credentialsEncrypted as string
    await expect(decryptConnectorPayload(SECRET, stored)).resolves.toMatchObject({ refreshToken: 'refresh-2' })
  })

  it('asks the member to reconnect when Trakt refuses the session', async () => {
    const { deps, connectors } = await connectedDeps(emptyLibrary)
    ;(deps.trakt as TraktGateway).library = async () => {
      throw new Error('Trakt session expired.')
    }
    await expect(syncConnector(deps, env, 'user-1', 'connector-trakt')).rejects.toThrow()
    expect(connectors.get('connector-trakt')?.status).toBe('reauth_required')
  })

  it('takes a request policy for film connectors only', async () => {
    const { deps, connectors } = await connectedDeps(emptyLibrary)
    await expect(
      updateConnector(deps, 'user-1', 'connector-trakt', { requestPolicy: 'request' }),
    ).resolves.toMatchObject({ requestPolicy: 'request' })
    expect(connectors.get('connector-trakt')?.settings).toEqual({ requestPolicy: 'request' })

    connectors.set('music', { ...(connectors.get('connector-trakt') as ConnectorRecord), id: 'music', kind: 'netease' })
    await expect(updateConnector(deps, 'user-1', 'music', { requestPolicy: 'request' })).rejects.toBeInstanceOf(
      ConnectorPolicyUnsupportedError,
    )
  })
})

describe('film connectors in a listing', () => {
  it('shows their policy and counts, and keeps the policy when Douban is saved again', async () => {
    const { deps, connectors } = traktDeps({})
    await saveDoubanConnector(deps, 'user-1', {
      profileId: 'https://www.douban.com/people/saltbo/',
      enabled: true,
      requestPolicy: 'request',
    })
    await saveDoubanConnector(deps, 'user-1', { profileId: 'saltbo2', enabled: true })
    expect(connectors.get('connector-douban')?.settings).toEqual({ requestPolicy: 'request' })
    connectors.set('music', {
      ...(connectors.get('connector-douban') as ConnectorRecord),
      id: 'music',
      kind: 'netease',
    })
    deps.musicPlatforms = new Map([
      ['netease', { id: 'netease', capabilities: ['profiles'], accountAuth: { modes: ['qr'] } }],
    ]) as never
    const items = await listConnectors(deps, 'user-1')
    expect(items.map((item) => [item.kind, item.externalAccountId, item.requestPolicy, item.imported])).toEqual([
      ['douban', 'saltbo2', 'request', { saved: 3, watched: 4 }],
      ['netease', 'saltbo2', null, null],
    ])
  })
})
