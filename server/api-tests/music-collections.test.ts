import { env } from 'cloudflare:test'
import { createDeps } from '@server/composition'
import { albumKey, albumTrackKey, artistKey, PROVIDERS } from '@server/modules/library'
import { listMusicCollections } from '@server/usecases/music-library'
import type { SongInput } from '@server/usecases/ports'
import { readSongList } from '@server/usecases/song-lists'
import { beforeEach, describe, expect, it } from 'vitest'
import { fileObject } from './library-fixtures'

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

/** A synced playlist chosen into a list of the member's. */
async function chosenPlaylist(deps: ReturnType<typeof createDeps>, userId: string, connectorId: string, id: string) {
  const playlist = await deps.connectorPlaylistsRepo.upsert(connectorId, playlistInput(id), Date.now())
  const list = await deps.songListsRepo.create(userId, id)
  await deps.connectorPlaylistsRepo.setList(playlist.id, list.id, Date.now())
  return { playlist, listId: list.id }
}

describe('songs, lists and synced playlists in D1', () => {
  it('removes stale playlists when the remote account has more than 100 playlists', async () => {
    const deps = createDeps(env)
    for (let index = 0; index < 105; index += 1) {
      await deps.connectorPlaylistsRepo.upsert(CONNECTOR_ID, playlistInput(`playlist-${index}`), Date.now())
    }

    const remoteIds = Array.from({ length: 104 }, (_, index) => `playlist-${index}`)
    const removed = await deps.connectorPlaylistsRepo.removeMissing(CONNECTOR_ID, remoteIds, Date.now())

    expect(removed.map((item) => item.externalId)).toEqual(['playlist-104'])
    const remaining = await deps.connectorPlaylistsRepo.listForConnector(CONNECTOR_ID)
    expect(remaining).toHaveLength(104)
    expect(remaining.every((item) => item.provider === 'netease' && item.userId === USER_ID)).toBe(true)
  }, 15_000)

  it("keeps a playlist's automatic requests as its own setting [spec: music/playlist-auto-download-matched]", async () => {
    const deps = createDeps(env)
    const { playlist, listId } = await chosenPlaylist(deps, USER_ID, CONNECTOR_ID, 'auto-requests')
    expect(playlist).toMatchObject({ isRequestingSongs: false, requestsCheckedAt: null })

    expect(await deps.connectorPlaylistsRepo.setRequestingSongs(playlist.id, true, 1_000)).toMatchObject({
      isRequestingSongs: true,
      listId,
    })
    await deps.connectorPlaylistsRepo.markRequestsChecked(playlist.id, 2_000)
    expect(await deps.connectorPlaylistsRepo.findByList(listId)).toMatchObject({ requestsCheckedAt: 2_000 })
    expect((await deps.connectorPlaylistsRepo.listRequestingSongs()).map((item) => item.id)).toContain(playlist.id)
    // A sync rewriting the playlist keeps the setting and the choice.
    await deps.connectorPlaylistsRepo.upsert(CONNECTOR_ID, playlistInput('auto-requests'), 3_000)
    expect(await deps.connectorPlaylistsRepo.get(playlist.id)).toMatchObject({ isRequestingSongs: true, listId })

    await deps.connectorPlaylistsRepo.setRequestingSongs(playlist.id, false, 4_000)
    expect((await deps.connectorPlaylistsRepo.listRequestingSongs()).map((item) => item.id)).not.toContain(playlist.id)
  })

  it('replaces a playlist of more than 25 songs, and adds or removes one song as one entry', async () => {
    const deps = createDeps(env)
    const { listId } = await chosenPlaylist(deps, USER_ID, CONNECTOR_ID, 'large-playlist')
    const itemIds = await deps.songsRepo.record(Array.from({ length: 30 }, (_, index) => songInput(`large-${index}`)))

    await deps.songListsRepo.replace(listId, itemIds)
    const entries = await deps.songListsRepo.entries(listId)
    expect(entries.map((entry) => entry.song.externalId)).toEqual(
      Array.from({ length: 30 }, (_, index) => `large-${index}`),
    )

    const [extra] = await deps.songsRepo.record([songInput('large-extra')])
    await deps.songListsRepo.add(listId, extra as string)
    await deps.songListsRepo.add(listId, extra as string)
    expect(await deps.songListsRepo.entries(listId)).toHaveLength(31)
    expect(await deps.songListsRepo.remove(listId, itemIds[0] as string)).toBe(true)
    expect(await deps.songListsRepo.has(listId, [itemIds[0] as string, extra as string])).toEqual(new Set([extra]))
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
    const deps = createDeps(env)
    const mine = await chosenPlaylist(deps, USER_ID, CONNECTOR_ID, 'shared-mine')
    const theirs = await chosenPlaylist(deps, OTHER_USER_ID, OTHER_CONNECTOR_ID, 'shared-theirs')
    const [seven, eight] = await deps.songsRepo.record([songInput('track-7'), songInput('track-8')])
    await deps.songListsRepo.replace(mine.listId, [seven as string])
    await deps.songListsRepo.replace(theirs.listId, [seven as string, eight as string])

    // The source checks each song of every member's synced playlists once.
    const listed = await deps.songsRepo.listListed('netease', null, 500)
    const due = listed.filter((song) => ['track-7', 'track-8'].includes(song.externalId))
    expect(due.map((song) => song.externalId).sort()).toEqual(['track-7', 'track-8'])
    await deps.songAvailabilityRepo.save(
      SOURCE_ID,
      due.map((song) => ({
        itemId: song.id,
        status: song.externalId === 'track-7' ? ('available' as const) : ('unavailable' as const),
        reason: song.externalId === 'track-7' ? null : ('membership_required' as const),
        providerCode: '200',
        providerDetails: song.externalId === 'track-7' ? {} : ({ fee: 1 } as Record<string, number>),
        checkedAt: 1_000,
      })),
    )

    expect((await readSongList(deps, USER_ID, mine.listId))?.tracks.map((track) => track.downloadStatus)).toEqual([
      'available',
    ])
    expect((await readSongList(deps, OTHER_USER_ID, theirs.listId))?.tracks).toEqual([
      expect.objectContaining({ downloadStatus: 'available' }),
      expect.objectContaining({ downloadStatus: 'unavailable', downloadReason: 'membership_required' }),
    ])
    // Another member's list is not theirs to read.
    expect(await readSongList(deps, USER_ID, theirs.listId)).toBeNull()

    // A removed source's answers are not shown; the next source of the service checks again.
    await env.DB.prepare('UPDATE music_sources SET deleted_at = ? WHERE id = ?').bind(Date.now(), SOURCE_ID).run()
    expect((await readSongList(deps, USER_ID, mine.listId))?.tracks[0]).toMatchObject({ downloadStatus: 'unknown' })
    await deps.songAvailabilityRepo.clear(SOURCE_ID)
    expect(await deps.songAvailabilityRepo.forItems(SOURCE_ID, [seven as string])).toEqual(new Map())
  })

  it('lists each list of songs with the number of songs it has', async () => {
    const deps = createDeps(env)
    const liked = await deps.songListsRepo.likedSongs(USER_ID)
    const { listId } = await chosenPlaylist(deps, USER_ID, CONNECTOR_ID, 'counted')
    const [one, two, three] = await deps.songsRepo.record([songInput('c-1'), songInput('c-2'), songInput('c-3')])
    await deps.songListsRepo.add(liked.id, one as string)
    await deps.songListsRepo.replace(listId, [one as string, two as string, three as string])
    await deps.songListsRepo.remove(listId, three as string)

    const lists = await listMusicCollections(deps, USER_ID)
    expect(Object.fromEntries(lists.map((list) => [list.id, list.trackCount]))).toEqual({
      [liked.id]: 1,
      [listId]: 2,
    })
  })

  it('lists songs the library lacks beside those it holds, and says which are held', async () => {
    const deps = createDeps(env)
    const storage = await env.DB.prepare(
      `INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, is_default, is_enabled, created_at, updated_at)
       VALUES (?, 'Music', 's3', 'https://s3.music.test', 'media', 'v1.sealed', 0, 1, ?, ?) RETURNING id`,
    )
      .bind(crypto.randomUUID(), Date.now(), Date.now())
      .first<{ id: string }>()
    const releaseGroup = crypto.randomUUID()
    const recording = crypto.randomUUID()
    await fileObject(
      {
        collection: 'music',
        items: [
          { key: artistKey(crypto.randomUUID()), card: { title: 'Radiohead' } },
          { key: albumKey(releaseGroup), card: { title: 'OK Computer' } },
          {
            key: albumTrackKey(releaseGroup, 1, 2),
            indexNumber: 2,
            parentIndexNumber: 1,
            card: { title: 'Paranoid Android' },
            externalIds: [{ provider: PROVIDERS.musicbrainzRecording, externalId: recording }],
          },
        ],
      },
      { storageId: storage?.id as string, objectKey: 'Music/Radiohead/OK Computer/02 Paranoid Android.flac' },
    )
    const { listId } = await chosenPlaylist(deps, USER_ID, CONNECTOR_ID, 'held-mix')
    const [held, missing] = await deps.songsRepo.record([songInput('paranoid'), songInput('not-held')])
    await deps.songsRepo.setMatch(
      held as string,
      {
        recordingKey: `musicbrainz:recording:${recording}`,
        albumKey: `musicbrainz:release-group:${releaseGroup}`,
        checkedAt: 1_000,
      },
      1_000,
    )
    await deps.songListsRepo.replace(listId, [held as string, missing as string])

    const list = await readSongList(deps, USER_ID, listId)
    expect(list?.tracks.map((track) => [track.externalId, track.held, track.musicbrainz.status])).toEqual([
      ['paranoid', true, 'matched'],
      ['not-held', false, 'pending'],
    ])
  })
})

function playlistInput(externalId: string) {
  return {
    externalId,
    title: externalId,
    description: null,
    coverUrl: null,
    ownerName: 'Music Tester',
    trackCount: 0,
    remoteUpdatedAt: null,
  }
}

function songInput(externalId: string): SongInput {
  return {
    provider: 'netease',
    externalId,
    title: externalId,
    artists: ['Artist'],
    coverUrl: null,
    durationMs: 180_000,
    album: null,
  }
}
