import { env } from 'cloudflare:test'
import { createMusicCollectionsRepo } from '@server/adapters/repos/music-collections'
import { createDb } from '@server/db/client'
import type { MusicTrackInput } from '@server/usecases/ports'
import { beforeEach, describe, expect, it } from 'vitest'

const USER_ID = 'music-test-user'
const CONNECTOR_ID = 'music-test-connector'
const SOURCE_ID = 'music-test-source'
const OTHER_USER_ID = 'music-test-other-user'
const OTHER_CONNECTOR_ID = 'music-test-other-connector'

beforeEach(async () => {
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      USER_ID,
      'Music Tester',
      'music-repo@airkino.test',
      'admin',
      Date.now(),
      Date.now(),
    ),
    env.DB.prepare(
      'INSERT INTO connectors (id, user_id, kind, external_account_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(CONNECTOR_ID, USER_ID, 'netease', 'netease-user', 'Netease User', now, now),
    env.DB.prepare(
      'INSERT INTO music_sources (id, platform, external_account_id, credentials_encrypted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(SOURCE_ID, 'netease', 'instance-account', 'v1.sealed', Date.now(), Date.now()),
  ])
})

describe('music collections repository in D1', () => {
  it('removes stale collections when the remote account has more than 100 playlists', async () => {
    const repo = createMusicCollectionsRepo(createDb(env))
    for (let index = 0; index < 105; index += 1) {
      await repo.upsert(USER_ID, playlistInput(`playlist-${index}`))
    }

    const remoteIds = Array.from({ length: 104 }, (_, index) => `playlist-${index}`)
    await repo.deleteMissingConnectorCollections(CONNECTOR_ID, remoteIds)

    const remaining = await repo.listForConnector(USER_ID, CONNECTOR_ID)
    expect(remaining).toHaveLength(104)
    expect(remaining.some((item) => item.externalId === 'playlist-104')).toBe(false)
  }, 15_000)

  it('replaces the complete library selection in one batch operation', async () => {
    const repo = createMusicCollectionsRepo(createDb(env))
    const collections = []
    for (let index = 0; index < 105; index += 1) {
      collections.push(await repo.upsert(USER_ID, playlistInput(`selection-${index}`, '2026-07-20T00:00:00.000Z')))
    }
    const selectedIds = collections.filter((_item, index) => index % 2 === 0).map((item) => item.id)

    await repo.setLibrarySelections(USER_ID, CONNECTOR_ID, selectedIds, '2026-07-21T02:00:00.000Z')

    const saved = await repo.listForConnector(USER_ID, CONNECTOR_ID)
    expect(
      saved
        .filter((item) => item.libraryAddedAt)
        .map((item) => item.id)
        .sort(),
    ).toEqual([...selectedIds].sort())
  })

  it("keeps a playlist's automatic requests as its own setting [spec: music/playlist-auto-download-matched]", async () => {
    const repo = createMusicCollectionsRepo(createDb(env))
    const playlist = await repo.upsert(USER_ID, playlistInput('auto-requests', '2026-07-20T00:00:00.000Z'))
    expect(playlist).toMatchObject({ automaticRequests: false, requestsCheckedAt: null })

    expect(await repo.setAutomaticRequests(OTHER_USER_ID, playlist.id, true, '2026-07-21T00:00:00.000Z')).toBeNull()
    expect(await repo.setAutomaticRequests(USER_ID, playlist.id, true, '2026-07-21T00:00:00.000Z')).toMatchObject({
      automaticRequests: true,
    })
    await repo.markRequestsChecked(playlist.id, '2026-07-21T01:00:00.000Z')
    expect((await repo.getDetails(USER_ID, playlist.id))?.automaticRequests).toEqual({
      enabled: true,
      checkedAt: '2026-07-21T01:00:00.000Z',
    })
    expect((await repo.listWithAutomaticRequests()).map((item) => item.id)).toEqual([playlist.id])
    // A sync rewriting the playlist keeps the setting.
    await repo.upsert(USER_ID, playlistInput('auto-requests', '2026-07-22T00:00:00.000Z'))
    expect((await repo.get(USER_ID, playlist.id))?.automaticRequests).toBe(true)

    await repo.setAutomaticRequests(USER_ID, playlist.id, false, '2026-07-23T00:00:00.000Z')
    expect(await repo.listWithAutomaticRequests()).toEqual([])
  })

  it('replaces a playlist containing more than 25 tracks', async () => {
    const repo = createMusicCollectionsRepo(createDb(env))
    const collection = await repo.upsert(USER_ID, playlistInput('large-playlist'))
    const tracks = Array.from({ length: 30 }, (_, index) => trackInput(index))

    await repo.replaceTracks(collection.id, tracks)

    const details = await repo.getDetails(USER_ID, collection.id)
    expect(details?.tracks).toHaveLength(30)
    expect(details?.tracks.map((track) => track.position)).toEqual(Array.from({ length: 30 }, (_, index) => index + 1))
    expect(details?.tracks[0]).toMatchObject({ downloadStatus: 'unknown', downloadCheckedAt: null })

    await repo.setTrackAvailabilities(
      SOURCE_ID,
      (details?.tracks ?? []).map((track, index) => {
        const providerDetails: Record<string, string | number | boolean | null> =
          index % 2 === 0 ? {} : { fee: 1, payed: 0 }
        return {
          trackId: track.id,
          status: index % 2 === 0 ? ('available' as const) : ('unavailable' as const),
          reason: index % 2 === 0 ? null : ('membership_required' as const),
          providerCode: index % 2 === 0 ? '200' : '404',
          providerDetails,
          checkedAt: '2026-07-21T01:00:00.000Z',
        }
      }),
    )
    const updated = await repo.getDetails(USER_ID, collection.id)
    expect(updated?.tracks[0]).toMatchObject({
      downloadStatus: 'available',
      downloadCheckedAt: '2026-07-21T01:00:00.000Z',
    })
    expect(updated?.tracks[1]).toMatchObject({
      downloadStatus: 'unavailable',
      downloadReason: 'membership_required',
      downloadProviderCode: '404',
    })
  })

  it('shares fresh availability across playlists and returns each track once for checking', async () => {
    const repo = createMusicCollectionsRepo(createDb(env))
    const first = await repo.upsert(USER_ID, playlistInput('playlist-a', '2026-07-20T00:00:00.000Z'))
    const second = await repo.upsert(USER_ID, playlistInput('playlist-b', '2026-07-20T00:00:00.000Z'))
    await repo.replaceTracks(first.id, [trackInput(1)])
    await repo.replaceTracks(second.id, [trackInput(1)])

    const uncached = await repo.listTracksForAvailabilityCheck(SOURCE_ID, 'netease', '2026-07-21T00:00:00.000Z', 500)
    expect(uncached).toHaveLength(1)

    await repo.setTrackAvailabilities(SOURCE_ID, [
      {
        trackId: uncached[0]?.id ?? '',
        status: 'available',
        reason: null,
        providerCode: '200',
        providerDetails: {},
        checkedAt: '2026-07-21T01:00:00.000Z',
      },
    ])
    const fresh = await repo.listTracksForAvailabilityCheck(SOURCE_ID, 'netease', '2026-07-21T00:00:00.000Z', 500)
    expect(fresh).toEqual([])
    expect((await repo.getDetails(USER_ID, second.id))?.tracks[0]).toMatchObject({ downloadStatus: 'available' })

    await repo.clearTrackAvailabilities(SOURCE_ID)
    expect((await repo.getDetails(USER_ID, first.id))?.tracks[0]).toMatchObject({ downloadStatus: 'unknown' })

    await repo.setTrackAvailabilities(SOURCE_ID, [
      {
        trackId: uncached[0]?.id ?? '',
        status: 'unknown',
        reason: 'provider_error',
        providerCode: '503',
        providerDetails: {},
        checkedAt: '2026-07-21T01:00:00.000Z',
      },
    ])
    expect(await repo.listTracksForAvailabilityCheck(SOURCE_ID, 'netease', '2026-07-21T00:00:00.000Z', 500)).toEqual([])
    expect(
      await repo.listTracksForAvailabilityCheck(SOURCE_ID, 'netease', '2026-07-21T02:00:00.000Z', 500),
    ).toHaveLength(1)
  })

  it('keeps one answer per music source and song, which every member sees [spec: music/source-availability]', async () => {
    const now = new Date().toISOString()
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (id, name, email, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).bind(OTHER_USER_ID, 'Other Member', 'music-repo-other@airkino.test', 'user', Date.now(), Date.now()),
      env.DB.prepare(
        'INSERT INTO connectors (id, user_id, kind, external_account_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(OTHER_CONNECTOR_ID, OTHER_USER_ID, 'netease', 'other-netease-user', 'Other', now, now),
    ])
    const repo = createMusicCollectionsRepo(createDb(env))
    const mine = await repo.upsert(USER_ID, playlistInput('shared-mine', '2026-07-20T00:00:00.000Z'))
    const theirs = await repo.upsert(OTHER_USER_ID, {
      ...playlistInput('shared-theirs', '2026-07-20T00:00:00.000Z'),
      connectorId: OTHER_CONNECTOR_ID,
    })
    await repo.replaceTracks(mine.id, [trackInput(7)])
    await repo.replaceTracks(theirs.id, [trackInput(7), trackInput(8)])

    // The source checks each song of every member's synced playlists once.
    const due = await repo.listTracksForAvailabilityCheck(SOURCE_ID, 'netease', '2026-07-21T00:00:00.000Z', 500)
    expect(due.map((track) => track.externalId).sort()).toEqual(['track-7', 'track-8'])
    await repo.setTrackAvailabilities(
      SOURCE_ID,
      due.map((track) => ({
        trackId: track.id,
        status: track.externalId === 'track-7' ? ('available' as const) : ('unavailable' as const),
        reason: track.externalId === 'track-7' ? null : ('membership_required' as const),
        providerCode: '200',
        providerDetails: {},
        checkedAt: '2026-07-21T01:00:00.000Z',
      })),
    )

    expect((await repo.getDetails(USER_ID, mine.id))?.tracks[0]).toMatchObject({ downloadStatus: 'available' })
    expect((await repo.getDetails(OTHER_USER_ID, theirs.id))?.tracks.map((track) => track.downloadStatus)).toEqual([
      'available',
      'unavailable',
    ])

    // A removed source's answers are not shown; the next source of the service checks again.
    await env.DB.prepare('UPDATE music_sources SET deleted_at = ? WHERE id = ?').bind(Date.now(), SOURCE_ID).run()
    expect((await repo.getDetails(USER_ID, mine.id))?.tracks[0]).toMatchObject({ downloadStatus: 'unknown' })
  })
})

function playlistInput(externalId: string, libraryAddedAt: string | null = null) {
  return {
    connectorId: CONNECTOR_ID,
    kind: 'playlist' as const,
    provider: 'netease' as const,
    externalId,
    title: externalId,
    description: null,
    coverUrl: null,
    ownerName: 'Music Tester',
    trackCount: 0,
    libraryAddedAt,
    remoteUpdatedAt: null,
    lastSyncedAt: null,
  }
}

function trackInput(index: number): MusicTrackInput {
  const externalId = `track-${index}`
  return {
    provider: 'netease',
    externalId,
    mediaKey: `netease:track:${externalId}`,
    title: externalId,
    artists: ['Artist'],
    release: null,
    coverUrl: null,
    durationMs: 180_000,
    isrcs: [],
    addedAt: null,
  }
}
