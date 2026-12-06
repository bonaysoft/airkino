import { removeFavoriteSong, setFavoriteSong, songItem } from '@server/modules/shelf/usecases/song-lists'
import {
  connectorRecord,
  createMemoryConnectorsRepo,
  createMemorySubscriptionsRepo,
  subscriptionRecord,
} from '@server/modules/subscriptions/testing'
import { memorySongAvailability, memorySongLists, memorySongs } from '@server/test-support/memory-music'
import type { MusicFavoriteTrackInput } from '@shared/types/shelf'
import { describe, expect, it, vi } from 'vitest'
import {
  getFavoriteSongs,
  getMusicCollection,
  listMusicCollections,
  listOpenBookRequests,
  removeMusicCollection,
} from './composed-pages'
import type { Deps } from './deps'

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
  const connectors = createMemoryConnectorsRepo([
    connectorRecord({
      id: 'connector-1',
      userId: 'user-1',
      kind: 'netease',
      playlists: [
        {
          id: 'playlist-p-1',
          externalId: 'p-1',
          title: 'Road trip',
          description: null,
          coverUrl: null,
          ownerName: 'Me',
          trackCount: 3,
          remoteUpdatedAt: null,
        },
      ],
    }),
  ])
  const subscriptions = createMemorySubscriptionsRepo()
  const availability = memorySongAvailability()
  const deps = {
    songsRepo: songs.repo,
    songListsRepo: lists.repo,
    connectorsRepo: connectors,
    subscriptionsRepo: subscriptions,
    songAvailabilityRepo: availability.repo,
    musicSourcesRepo: {
      findByPlatform: async (platform: string) => (platform === 'netease' ? { id: 'source-1' } : null),
    },
    requestsRepo: { listForRequester: async () => [] },
  } as unknown as Deps
  return { deps, songs, lists, subscriptions, availability }
}

/** A playlist of connector-1 the member chose, syncing into the list. */
function syncedPlaylist(
  subscriptions: ReturnType<typeof createMemorySubscriptionsRepo>,
  listId: string,
  action: 'mark' | 'request' = 'mark',
) {
  return subscriptions.subscribe(
    subscriptionRecord({
      userId: 'user-1',
      source: 'playlist',
      sourceKey: 'netease:p-1',
      connectorId: 'connector-1',
      listId,
      action,
      title: 'Road trip',
    }),
  )
}

/** Likes or unlikes a song for user-1, then reads their liked songs as the page does. */
async function like(deps: Deps, track: MusicFavoriteTrackInput, selected: boolean) {
  await setFavoriteSong(deps, 'user-1', track, selected)
  return getFavoriteSongs(deps, 'user-1')
}

describe('the item of a song a member likes', () => {
  it('names a MusicBrainz recording the songs do not know by the item the music kind makes for it', async () => {
    const { deps } = createDeps()
    const itemOf = vi.fn(async () => 'track-item')
    const withKinds = { ...deps, mediaKinds: { music: { library: { itemOf } } } } as unknown as Deps
    const recording = 'musicbrainz:recording:rec-new'
    expect(await songItem(withKinds, { mediaKey: recording })).toBe('track-item')
    expect(itemOf).toHaveBeenCalledWith(withKinds, recording)
  })
})

describe('liked songs', () => {
  it('makes the list on the first like, and likes a song once, one entry at a time', async () => {
    const { deps, lists } = createDeps()
    expect(await getFavoriteSongs(deps, 'user-1')).toBeNull()

    const first = await like(deps, neteaseSong, true)
    const second = await like(deps, neteaseSong, true)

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
    await like(deps, neteaseSong, true)

    const result = await like(deps, neteaseSong, false)

    expect(result).toMatchObject({ kind: 'favorites', trackCount: 0 })
    expect(result?.tracks).toEqual([])
  })

  it('likes a MusicBrainz song on the item the catalog knows, and shows it held [spec: music/playlist-song-in-library]', async () => {
    const { deps } = createDeps()
    const liked = await like(
      deps,
      { ...neteaseSong, provider: 'musicbrainz', externalId: 'rec-held', mediaKey: 'musicbrainz:recording:rec-held' },
      true,
    )
    expect(liked?.tracks.map((track) => [track.id, track.held])).toEqual([['held-song', true]])
  })

  it('opens the list with each song request and its source answer', async () => {
    const { deps, availability } = createDeps()
    const liked = await like(deps, neteaseSong, true)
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
    await like(deps, neteaseSong, true)
    await removeFavoriteSong(deps, 'user-1', neteaseSong.mediaKey)
    await removeFavoriteSong(deps, 'user-1', neteaseSong.mediaKey)
    expect((await getFavoriteSongs(deps, 'user-1'))?.tracks).toEqual([])
  })
})

describe('the member’s playlists', () => {
  it('lists liked songs and chosen synced playlists, not other lists', async () => {
    const { deps, lists, subscriptions } = createDeps()
    await like(deps, neteaseSong, true)
    const list = await lists.repo.create('user-1', 'Road trip')
    await syncedPlaylist(subscriptions, list.id)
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
  it('ends its subscription, so it stops syncing and requesting, drops its list and keeps the playlist offered by its connector [spec: music/playlist-auto-download-matched]', async () => {
    const { deps, lists, subscriptions } = createDeps()
    const list = await lists.repo.create('user-1', 'Road trip')
    const synced = await syncedPlaylist(subscriptions, list.id, 'request')

    expect(await removeMusicCollection(deps, 'user-1', list.id)).toBe(true)
    expect(await subscriptions.get(synced.id)).toBeNull()
    expect((await deps.connectorsRepo.get('user-1', 'connector-1'))?.playlists.map((item) => item.externalId)).toEqual([
      'p-1',
    ])
    expect(await lists.repo.get('user-1', list.id)).toBeNull()
    expect(await removeMusicCollection(deps, 'user-1', list.id)).toBe(false)
  })
})

describe('author page open book requests [spec: books/author-page]', () => {
  it('reads the open requests for books, asked for whole or as audiobooks', async () => {
    const listOpenOfTypes = vi.fn().mockResolvedValue([])
    const deps = { requestsRepo: { listOpenOfTypes } } as unknown as Deps

    await expect(listOpenBookRequests(deps)).resolves.toEqual([])
    expect(listOpenOfTypes).toHaveBeenCalledWith(['Book', 'AudioBook'])
  })
})
