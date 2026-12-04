import { encryptConnectorCredentials } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  checkMusicSourceHealth,
  deleteMusicSource,
  listMusicSourcePlatforms,
  listMusicSources,
  refreshMusicSourceAvailability,
  updateMusicSource,
} from './music-sources'
import type { MusicSourceRecord, MusicTrackAvailabilityCheckResult, MusicTrackRecord } from './ports'

const secret = 'music-sources-test-secret-at-least-32-characters'
const env = { connectorCredentialsSecret: secret } as Env

async function sourceRecord(overrides: Partial<MusicSourceRecord> = {}): Promise<MusicSourceRecord> {
  return {
    id: 'source-1',
    platform: 'netease',
    externalAccountId: '7',
    displayName: 'Household VIP',
    avatarUrl: null,
    credentialsEncrypted: await encryptConnectorCredentials(secret, ['MUSIC_U=paid-account']),
    status: 'connected',
    enabled: true,
    priority: 1,
    healthMessage: null,
    healthCheckedAt: null,
    createdAt: Date.parse('2026-12-04T00:00:00.000Z'),
    updatedAt: Date.parse('2026-12-04T00:00:00.000Z'),
    ...overrides,
  }
}

function track(id: string): MusicTrackRecord {
  return {
    id,
    provider: 'netease',
    externalId: `remote-${id}`,
    mediaKey: `netease:track:remote-${id}`,
    title: id,
    artists: ['Artist'],
    release: null,
    coverUrl: null,
    durationMs: null,
    isrcs: [],
    musicbrainz: { status: 'pending', recordingKey: null, albumKey: null },
  }
}

function fixture(
  source: MusicSourceRecord | null,
  session: {
    account?: () => Promise<unknown>
    checkTrackAvailability?: (ids: string[]) => Promise<MusicTrackAvailabilityCheckResult>
  } = {},
) {
  const opened: unknown[] = []
  const update = vi.fn(async (_id: string, patch: Partial<MusicSourceRecord>) =>
    source ? { ...source, ...patch } : null,
  )
  const pages = [[track('t1'), track('t2')], []]
  const deps = {
    musicSourcesRepo: {
      list: async () => (source ? [source] : []),
      get: async () => source,
      findByPlatform: async () => source,
      update,
      delete: vi.fn(async () => Boolean(source)),
    },
    musicCollectionsRepo: {
      listTracksForAvailabilityCheck: vi.fn(async () => pages.shift() ?? []),
      setTrackAvailabilities: vi.fn(async () => undefined),
      clearTrackAvailabilities: vi.fn(async () => undefined),
    },
    musicPlatforms: new Map([
      [
        'netease',
        {
          id: 'netease',
          capabilities: ['profiles', 'download'],
          accountAuth: { modes: ['qr', 'sms'] },
          open: (credentials: unknown) => {
            opened.push(credentials)
            return {
              account: session.account ?? (async () => ({ externalAccountId: '7' })),
              checkTrackAvailability: session.checkTrackAvailability ?? vi.fn(),
            }
          },
        },
      ],
      ['profiles-only', { id: 'profiles-only', capabilities: ['profiles'], accountAuth: { modes: ['qr'] } }],
    ]),
  } as unknown as Deps
  return { deps, update, opened }
}

describe('music sources [spec: music/sources-admin]', () => {
  it('offers the services that download songs with an account, and lists sources with their health', async () => {
    const f = fixture(await sourceRecord({ healthCheckedAt: Date.parse('2026-12-04T01:00:00.000Z') }))
    expect(listMusicSourcePlatforms(f.deps)).toEqual([{ platform: 'netease', authModes: ['qr', 'sms'] }])
    const [listed] = await listMusicSources(f.deps)
    expect(listed).toEqual({
      id: 'source-1',
      platform: 'netease',
      externalAccountId: '7',
      displayName: 'Household VIP',
      avatarUrl: null,
      status: 'connected',
      enabled: true,
      priority: 1,
      healthMessage: null,
      healthCheckedAt: '2026-12-04T01:00:00.000Z',
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
    })
    // The sealed sign-in never leaves the server.
    expect(JSON.stringify(listed)).not.toContain('v1.')
  })

  it('turns a source off, reorders it and removes it, and answers not found for an unknown one', async () => {
    const f = fixture(await sourceRecord())
    expect(await updateMusicSource(f.deps, 'source-1', { enabled: false, priority: 3 })).toMatchObject({
      enabled: false,
      priority: 3,
    })
    expect(f.update).toHaveBeenCalledWith('source-1', { enabled: false, priority: 3 }, expect.any(Number))
    await deleteMusicSource(f.deps, 'source-1')
    expect(f.deps.musicCollectionsRepo.clearTrackAvailabilities).toHaveBeenCalledWith('source-1')

    const none = fixture(null)
    await expect(updateMusicSource(none.deps, 'missing', { enabled: true })).rejects.toThrow('not found')
    await expect(deleteMusicSource(none.deps, 'missing')).rejects.toThrow('not found')
  })

  it('checks that the sign-in still works, and says when it must be signed in again', async () => {
    const healthy = fixture(await sourceRecord())
    expect(await checkMusicSourceHealth(healthy.deps, env, 'source-1')).toMatchObject({
      status: 'connected',
      message: null,
    })
    expect(healthy.opened).toEqual([['MUSIC_U=paid-account']])

    const signedOut = fixture(await sourceRecord(), { account: async () => null })
    expect(await checkMusicSourceHealth(signedOut.deps, env, 'source-1')).toMatchObject({
      status: 'reauth_required',
    })
    expect(signedOut.update).toHaveBeenCalledWith(
      'source-1',
      expect.objectContaining({ status: 'reauth_required', healthCheckedAt: expect.any(Number) }),
      expect.any(Number),
    )

    const unreachable = fixture(await sourceRecord(), {
      account: async () => {
        throw new Error('Netease request failed: 503')
      },
    })
    expect(await checkMusicSourceHealth(unreachable.deps, env, 'source-1')).toMatchObject({
      status: 'error',
      message: 'Netease request failed: 503',
    })

    await expect(checkMusicSourceHealth(fixture(null).deps, env, 'missing')).rejects.toThrow('not found')
  })
})

describe('instance-wide availability [spec: music/source-availability]', () => {
  it("checks every member's synced songs once, with the source's account", async () => {
    const check = vi.fn(async (ids: string[]) => ({
      results: new Map(
        ids.map((id) => [id, { status: 'available' as const, reason: null, providerCode: '200', providerDetails: {} }]),
      ),
      interrupted: null,
    }))
    const f = fixture(await sourceRecord(), { checkTrackAvailability: check })
    await refreshMusicSourceAvailability(f.deps, env, 'netease')

    expect(f.opened).toEqual([['MUSIC_U=paid-account']])
    expect(check).toHaveBeenCalledWith(['remote-t1', 'remote-t2'])
    expect(f.deps.musicCollectionsRepo.listTracksForAvailabilityCheck).toHaveBeenCalledWith(
      'source-1',
      'netease',
      expect.any(String),
      500,
    )
    expect(f.deps.musicCollectionsRepo.setTrackAvailabilities).toHaveBeenCalledWith('source-1', [
      expect.objectContaining({ trackId: 't1', status: 'available' }),
      expect.objectContaining({ trackId: 't2', status: 'available' }),
    ])
  })

  it('skips a source that must be signed in again or is off, and marks one the service signs out', async () => {
    for (const overrides of [{ status: 'reauth_required' as const }, { enabled: false }]) {
      const check = vi.fn()
      const f = fixture(await sourceRecord(overrides), { checkTrackAvailability: check })
      await refreshMusicSourceAvailability(f.deps, env, 'netease')
      expect(check).not.toHaveBeenCalled()
      expect(f.deps.musicCollectionsRepo.setTrackAvailabilities).not.toHaveBeenCalled()
    }
    await refreshMusicSourceAvailability(fixture(null).deps, env, 'netease')

    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fixture(await sourceRecord(), {
      checkTrackAvailability: async () => ({
        results: new Map(),
        interrupted: { reason: 'authentication_required', providerCode: '401', message: 'Sign in again.' },
      }),
    })
    await refreshMusicSourceAvailability(f.deps, env, 'netease')
    expect(f.deps.musicCollectionsRepo.setTrackAvailabilities).toHaveBeenCalledWith('source-1', [
      expect.objectContaining({ trackId: 't1', status: 'unknown', reason: 'authentication_required' }),
      expect.objectContaining({ trackId: 't2', status: 'unknown', reason: 'authentication_required' }),
    ])
    // The administrator's row says so.
    expect(f.update).toHaveBeenCalledWith(
      'source-1',
      expect.objectContaining({ status: 'reauth_required', healthMessage: expect.stringContaining('Sign in') }),
      expect.any(Number),
    )
  })
})
