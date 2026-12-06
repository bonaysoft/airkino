import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MusicCollectionDetails, MusicFavoriteTrackInput } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  getMusicCollection,
  listMusicCollections,
  removeFavoriteSong,
  removeMusicCollection,
  saveMusicAlbum,
  setFavoriteSong,
} from './music-library'
import type { MusicCollectionRecord, MusicTrackInput } from './ports'

const track: MusicFavoriteTrackInput = {
  provider: 'musicbrainz',
  externalId: 'recording-1',
  mediaKey: 'musicbrainz:recording:recording-1',
  title: 'Favorite Track',
  artists: ['Artist'],
  release: {
    id: 'release-1',
    provider: 'musicbrainz',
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
  let collection: MusicCollectionRecord | null = null
  let tracks: MusicTrackInput[] = []
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    musicCollectionsRepo: {
      find: async () => collection,
      upsert: async () => {
        collection = {
          id: 'favorites-1',
          userId: 'user-1',
          connectorId: null,
          kind: 'favorites',
          provider: 'airkino',
          externalId: 'favorite-songs',
          title: 'Favorite Songs',
          description: null,
          coverUrl: null,
          ownerName: null,
          trackCount: 0,
          libraryAddedAt: '2026-07-20T00:00:00.000Z',
          remoteUpdatedAt: null,
          lastSyncedAt: null,
          automaticRequests: false,
          requestsCheckedAt: null,
          createdAt: '2026-07-20T00:00:00.000Z',
          updatedAt: '2026-07-20T00:00:00.000Z',
        }
        return collection
      },
      getDetails: async (): Promise<MusicCollectionDetails | null> =>
        collection
          ? {
              ...collection,
              tracks: tracks.map((item, index) => ({
                ...item,
                id: `track-${index + 1}`,
                release: item.release ? { ...item.release, id: `release-${index + 1}` } : null,
                position: index + 1,
                addedAt: item.addedAt ?? null,
                musicbrainz: { status: 'matched', recordingKey: item.mediaKey, albumKey: null },
                downloadStatus: 'unknown',
                downloadReason: null,
                downloadProviderCode: null,
                downloadCheckedAt: null,
                request: null,
              })),
              automaticRequests: { enabled: false, checkedAt: null },
            }
          : null,
      replaceTracks: async (_collectionId: string, nextTracks: MusicTrackInput[]) => {
        tracks = nextTracks
      },
      updateSnapshot: async (_userId: string, _id: string, input: { trackCount: number; lastSyncedAt: string }) => {
        if (collection) collection = { ...collection, ...input }
        return collection
      },
    },
    requestsRepo: { listForRequester: async () => [] },
  }
  return { deps: deps as never as Deps, getTracks: () => tracks }
}

describe('Favorite Songs', () => {
  it('creates the system playlist lazily and avoids duplicate tracks', async () => {
    const fixture = createDeps()

    const first = await setFavoriteSong(fixture.deps, 'user-1', track, true)
    const second = await setFavoriteSong(fixture.deps, 'user-1', track, true)

    expect(first).toMatchObject({ kind: 'favorites', provider: 'airkino', trackCount: 1 })
    expect(second?.tracks).toHaveLength(1)
    expect(fixture.getTracks()).toHaveLength(1)
  })

  it('keeps the system playlist and removes an unfavorited track', async () => {
    const fixture = createDeps()
    await setFavoriteSong(fixture.deps, 'user-1', track, true)

    const result = await setFavoriteSong(fixture.deps, 'user-1', track, false)

    expect(result).toMatchObject({ kind: 'favorites', trackCount: 0 })
    expect(result?.tracks).toEqual([])
  })

  it('opens a collection with each song request', async () => {
    const { deps } = createDeps()
    await setFavoriteSong(deps, 'user-1', track, true)

    const details = await getMusicCollection(deps, 'user-1', 'favorites-1')

    expect(details?.tracks.map((item) => [item.mediaKey, item.request])).toEqual([[track.mediaKey, null]])
    expect(details?.automaticRequests).toEqual({ enabled: false, checkedAt: null })
  })

  it('removes an owned favorite by media key and permits repeated removal', async () => {
    const fixture = createDeps()
    await removeFavoriteSong(fixture.deps, 'user-1', track.mediaKey)
    expect(fixture.getTracks()).toEqual([])
    await setFavoriteSong(fixture.deps, 'user-1', track, true)
    await removeFavoriteSong(fixture.deps, 'user-1', track.mediaKey)
    await removeFavoriteSong(fixture.deps, 'user-1', track.mediaKey)
    expect(fixture.getTracks()).toEqual([])
  })
})

describe('saving a music album', () => {
  it('stores complete composed artwork with the saved album and its tracks', async () => {
    const { deps, getTracks } = createDeps()
    const id = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const mediaKey = `musicbrainz:release-group:${id}`
    const cover = 'https://covers.test/full'
    const read = vi.fn(async () => ({
      degraded: false,
      title: 'Album',
      artist: 'Artist',
      primaryType: 'Album',
      releaseGroupMbid: id,
      preferredRelease: { mbid: id },
      coverArt: { frontUrl: cover },
      media: [
        {
          position: 1,
          tracks: [{ recordingMbid: id, recordingMediaKey: `musicbrainz:recording:${id}`, title: 'Song', position: 1 }],
        },
      ],
    }))
    Object.assign(deps, {
      musicDetail: { album: read },
      mediaSourcesRepo: { findEnabled: async () => ({ options: { connection: 'proxy' }, credentials: {} }) },
      metadataCloud: {
        providers: async () => ['deezer'],
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      },
    })
    const save = vi.spyOn(deps.musicCollectionsRepo, 'upsert')

    await saveMusicAlbum(deps, 'user-1', mediaKey)

    expect(read).toHaveBeenCalledExactlyOnceWith(id)
    expect(save).toHaveBeenCalledWith('user-1', expect.objectContaining({ coverUrl: cover, externalId: mediaKey }))
    expect(getTracks()).toMatchObject([{ coverUrl: cover, release: { coverUrl: cover } }])
  })

  it('keeps existing saved tracks when the composed response is degraded or missing its edition', async () => {
    const { deps } = createDeps()
    const save = vi.spyOn(deps.musicCollectionsRepo, 'upsert')
    const replace = vi.spyOn(deps.musicCollectionsRepo, 'replaceTracks')
    const read = vi.fn(async () => ({ degraded: true, preferredRelease: {}, media: [] }))
    Object.assign(deps, {
      musicDetail: { album: read },
      mediaSourcesRepo: { findEnabled: async () => ({ options: { connection: 'proxy' }, credentials: {} }) },
      metadataCloud: { providers: async () => ['deezer'], baseUrl: () => 'https://airmeta.test' },
    })
    const key = 'musicbrainz:release-group:a74b1b7f-71a5-4011-9441-d0b5e4122711'
    await expect(saveMusicAlbum(deps, 'user-1', key)).rejects.toThrow('Complete album details')
    await setFavoriteSong(deps, 'user-1', track, true)
    save.mockClear()
    replace.mockClear()
    await expect(saveMusicAlbum(deps, 'user-1', key)).resolves.toMatchObject({ tracks: [{ mediaKey: track.mediaKey }] })
    read.mockResolvedValueOnce({ degraded: false, preferredRelease: null as never, media: [] })
    await expect(saveMusicAlbum(deps, 'user-1', key)).resolves.toMatchObject({ tracks: [{ mediaKey: track.mediaKey }] })
    expect(save).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('reads the album through the resolved MusicBrainz and Cover Art Archive targets', async () => {
    const details = vi.fn(async () => {
      throw new Error('stop after the read')
    })
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      mediaSourcesRepo: { findEnabled: async () => null },
      musicProvider: { details },
    } as never as Deps

    await expect(saveMusicAlbum(deps, 'user-1', 'musicbrainz:release-group:album')).rejects.toThrow(
      'stop after the read',
    )
    expect(details).toHaveBeenCalledWith(
      {
        musicbrainz: { baseUrl: 'https://musicbrainz.org/ws/2', language: 'en-US' },
      },
      'musicbrainz:release-group:album',
    )
  })
})

describe('saved albums', () => {
  const summary = (overrides: Record<string, unknown>) => ({
    id: 'c',
    kind: 'album',
    provider: 'musicbrainz',
    externalId: 'musicbrainz:release-group:ok',
    title: 'OK Computer',
    description: null,
    coverUrl: 'https://caa/ok.jpg',
    ownerName: 'Radiohead',
    trackCount: 12,
    libraryAddedAt: null,
    remoteUpdatedAt: null,
    lastSyncedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  })

  it('lists playlists without looking for covers', async () => {
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      musicCollectionsRepo: { listLibrary: async () => [summary({ kind: 'playlist', provider: 'netease' })] },
    } as never as Deps
    await expect(listMusicCollections(deps, 'user-1', 'playlist')).resolves.toHaveLength(1)
  })
})

describe('removing a synced playlist', () => {
  it('turns its automatic requests off and keeps the playlist for its connector [spec: music/playlist-auto-download-matched]', async () => {
    const setAutomaticRequests = vi.fn(async () => null)
    const setLibraryAdded = vi.fn(async () => undefined)
    const replaceTracks = vi.fn(async () => undefined)
    const deps = {
      siteSettings: createMemorySiteSettings(),
      userSettings: createMemoryUserSettings(),
      musicCollectionsRepo: {
        get: async () => ({ id: 'playlist-1', connectorId: 'connector-1', automaticRequests: true }),
        setAutomaticRequests,
        setLibraryAdded,
        replaceTracks,
      },
    } as unknown as Deps

    expect(await removeMusicCollection(deps, 'user-1', 'playlist-1')).toBe(true)
    expect(setAutomaticRequests).toHaveBeenCalledWith('user-1', 'playlist-1', false, expect.any(String))
    expect(setLibraryAdded).toHaveBeenCalledWith('user-1', 'playlist-1', null)
    expect(replaceTracks).toHaveBeenCalledWith('playlist-1', [])
  })
})
