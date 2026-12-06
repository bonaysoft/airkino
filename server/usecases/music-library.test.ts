import {
  memoryConnectorPlaylists,
  memorySongAvailability,
  memorySongLists,
  memorySongs,
} from '@server/test-support/memory-music'
import type { MusicFavoriteTrackInput } from '@shared/types'
import { describe, expect, it } from 'vitest'
import type { Deps } from './deps'
import {
  getFavoriteSongs,
  getMusicCollection,
  listMusicCollections,
  removeFavoriteSong,
  removeMusicCollection,
  setFavoriteSong,
} from './music-library'

const neteaseSong: MusicFavoriteTrackInput = {
  provider: 'netease',
  externalId: '42',
  mediaKey: 'netease:track:42',
  title: 'Favorite Track',
  artists: ['Artist'],
  release: {
    id: 'release-1',
    provider: 'netease',
    externalId: 'album-1',
    title: 'Album',
    artists: ['Artist'],
    releaseDate: '2024-01-01',
    releaseType: 'album',
    providerReleaseType: 'Album',
    coverUrl: null,
    discNumber: 1,
    trackNumber: 1,
  },
  coverUrl: null,
  durationMs: 180_000,
  isrcs: [],
}

function createDeps() {
  const songs = memorySongs([
    { id: 'held-song', provider: 'musicbrainz', externalId: 'rec-held', title: 'Held', held: true },
  ])
  const lists = memorySongLists(songs)
  const playlists = memoryConnectorPlaylists({ 'connector-1': { userId: 'user-1', kind: 'netease' } })
  const availability = memorySongAvailability()
  const deps = {
    songsRepo: songs.repo,
    songListsRepo: lists.repo,
    connectorPlaylistsRepo: playlists.repo,
    songAvailabilityRepo: availability.repo,
    musicSourcesRepo: {
      findByPlatform: async (platform: string) => (platform === 'netease' ? { id: 'source-1' } : null),
    },
    requestsRepo: { listForRequester: async () => [] },
  } as unknown as Deps
  return { deps, songs, lists, playlists, availability }
}

describe('liked songs', () => {
  it('makes the list on the first like, and likes a song once, one entry at a time', async () => {
    const { deps, lists } = createDeps()
    expect(await getFavoriteSongs(deps, 'user-1')).toBeNull()

    const first = await setFavoriteSong(deps, 'user-1', neteaseSong, true)
    const second = await setFavoriteSong(deps, 'user-1', neteaseSong, true)

    expect(first).toMatchObject({ kind: 'favorites', provider: 'airkino', trackCount: 1 })
    expect(second?.tracks).toHaveLength(1)
    // The service's song is a song of the catalog, under its album as the service names it.
    expect(second?.tracks[0]).toMatchObject({
      mediaKey: 'netease:track:42',
      held: false,
      release: { externalId: 'album-1', title: 'Album', trackNumber: 1 },
    })
    expect([...lists.entries.values()].flat()).toHaveLength(1)
  })

  it('keeps the list and takes out an unliked song', async () => {
    const { deps } = createDeps()
    await setFavoriteSong(deps, 'user-1', neteaseSong, true)

    const result = await setFavoriteSong(deps, 'user-1', neteaseSong, false)

    expect(result).toMatchObject({ kind: 'favorites', trackCount: 0 })
    expect(result?.tracks).toEqual([])
  })

  it('likes a MusicBrainz song on the item the catalog knows, and shows it held [spec: music/playlist-song-in-library]', async () => {
    const { deps } = createDeps()
    const liked = await setFavoriteSong(
      deps,
      'user-1',
      { ...neteaseSong, provider: 'musicbrainz', externalId: 'rec-held', mediaKey: 'musicbrainz:recording:rec-held' },
      true,
    )
    expect(liked?.tracks.map((track) => [track.id, track.held])).toEqual([['held-song', true]])
  })

  it('opens the list with each song request and its source answer', async () => {
    const { deps, availability } = createDeps()
    const liked = await setFavoriteSong(deps, 'user-1', neteaseSong, true)
    const songId = liked?.tracks[0]?.id as string
    await availability.repo.save('source-1', [
      {
        itemId: songId,
        status: 'unavailable',
        reason: 'membership_required',
        providerCode: '-10',
        providerDetails: {},
        checkedAt: 5,
      },
    ])

    const details = await getMusicCollection(deps, 'user-1', liked?.id as string)

    expect(
      details?.tracks.map((item) => [item.mediaKey, item.request, item.downloadStatus, item.downloadReason]),
    ).toEqual([[neteaseSong.mediaKey, null, 'unavailable', 'membership_required']])
    expect(details?.automaticRequests).toEqual({ enabled: false, checkedAt: null })
    expect(await getMusicCollection(deps, 'user-2', liked?.id as string)).toBeNull()
  })

  it('removes a liked song by media key and permits repeated removal', async () => {
    const { deps } = createDeps()
    await removeFavoriteSong(deps, 'user-1', neteaseSong.mediaKey)
    await setFavoriteSong(deps, 'user-1', neteaseSong, true)
    await removeFavoriteSong(deps, 'user-1', neteaseSong.mediaKey)
    await removeFavoriteSong(deps, 'user-1', neteaseSong.mediaKey)
    expect((await getFavoriteSongs(deps, 'user-1'))?.tracks).toEqual([])
  })
})

describe('the member’s playlists', () => {
  it('lists liked songs and chosen synced playlists, not other lists', async () => {
    const { deps, lists, playlists } = createDeps()
    await setFavoriteSong(deps, 'user-1', neteaseSong, true)
    const synced = await playlists.repo.upsert(
      'connector-1',
      {
        externalId: 'p-1',
        title: 'Road trip',
        description: null,
        coverUrl: null,
        ownerName: 'Me',
        trackCount: 3,
        remoteUpdatedAt: null,
      },
      1,
    )
    const list = await lists.repo.create('user-1', 'Road trip')
    await playlists.repo.setList(synced.id, list.id, 1)
    await lists.repo.create('user-1', 'Made in a Jellyfin client')

    const items = await listMusicCollections(deps, 'user-1')

    expect(items.map((item) => [item.kind, item.provider, item.title])).toEqual(
      expect.arrayContaining([
        ['favorites', 'airkino', 'Favorite Songs'],
        ['playlist', 'netease', 'Road trip'],
      ]),
    )
    expect(items).toHaveLength(2)
  })
})

describe('removing a synced playlist', () => {
  it('turns its automatic requests off, drops its list and keeps the playlist for its connector [spec: music/playlist-auto-download-matched]', async () => {
    const { deps, lists, playlists } = createDeps()
    const synced = await playlists.repo.upsert(
      'connector-1',
      {
        externalId: 'p-1',
        title: 'Road trip',
        description: null,
        coverUrl: null,
        ownerName: null,
        trackCount: 0,
        remoteUpdatedAt: null,
      },
      1,
    )
    const list = await lists.repo.create('user-1', 'Road trip')
    await playlists.repo.setList(synced.id, list.id, 1)
    await playlists.repo.setRequestingSongs(synced.id, true, 1)

    expect(await removeMusicCollection(deps, 'user-1', list.id)).toBe(true)
    expect(await playlists.repo.get(synced.id)).toMatchObject({ listId: null, isRequestingSongs: false })
    expect(await lists.repo.get('user-1', list.id)).toBeNull()
    expect(await removeMusicCollection(deps, 'user-1', list.id)).toBe(false)
  })
})
