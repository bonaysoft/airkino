import type { MusicCollectionDetails, MusicFavoriteTrackInput } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  listMusicCollections,
  removeFavoriteSong,
  removeMusicCollection,
  saveMusicAlbum,
  setFavoriteSong,
} from './music-library'
import type { AlbumArtworkQuery, MusicArtworkRecord, MusicCollectionRecord, MusicTrackInput } from './ports'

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
              subscription: null,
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
    mediaSubscriptionsRepo: { find: async () => null },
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
  it('reads the album through the resolved MusicBrainz and Cover Art Archive targets', async () => {
    const details = vi.fn(async () => {
      throw new Error('stop after the read')
    })
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      musicProvider: { details },
    } as never as Deps

    await expect(saveMusicAlbum(deps, 'user-1', 'musicbrainz:release-group:album')).rejects.toThrow(
      'stop after the read',
    )
    expect(details).toHaveBeenCalledWith(
      {
        musicbrainz: { baseUrl: 'https://musicbrainz.org/ws/2', language: 'en-US' },
        coverArt: { baseUrl: 'https://coverartarchive.org', language: 'en-US' },
        listenBrainzBaseUrl: 'https://api.listenbrainz.org/1',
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

  it("shows Deezer's cover on a saved MusicBrainz album and leaves other collections alone [spec: music/official-artwork]", async () => {
    const albumCovers = vi.fn(async () => [
      { imageUrl: 'https://dz/ok-1000.jpg', thumbnailUrl: 'https://dz/ok-500.jpg' },
    ])
    const synced = summary({
      id: 'p',
      kind: 'playlist',
      provider: 'netease',
      externalId: '1',
      coverUrl: 'https://ne/p.jpg',
    })
    const deps = {
      musicCollectionsRepo: { listLibrary: async () => [summary({}), synced] },
      musicArtwork: { albumCovers },
      metadataCloud: { providers: async () => ['deezer'], baseUrl: (provider: string) => `https://am/v1/${provider}` },
    } as never as Deps

    const listed = await listMusicCollections(deps, 'user-1', 'album')
    expect(listed.map((item) => item.coverUrl)).toEqual(['https://dz/ok-500.jpg', 'https://ne/p.jpg'])
    expect(albumCovers).toHaveBeenCalledWith([
      { key: 'musicbrainz:release-group:ok', title: 'OK Computer', artist: 'Radiohead' },
    ])
  })

  it('caps cold saved-album artwork at the first 24 rows and makes zero reads on another view', async () => {
    const albums = Array.from({ length: 60 }, (_, index) =>
      summary({ externalId: `musicbrainz:release-group:${index}` }),
    )
    const kept = new Map<string, MusicArtworkRecord>()
    const albumCovers = vi.fn(async (queries: AlbumArtworkQuery[]) => queries.map(() => null))
    const deps = {
      musicCollectionsRepo: { listLibrary: async () => albums },
      musicArtwork: { albumCovers },
      musicArtworkRepo: {
        find: async (keys: string[]) => new Map([...kept].filter(([key]) => keys.includes(key))),
        save: async (records: MusicArtworkRecord[]) => {
          for (const record of records) kept.set(record.subjectKey, record)
        },
      },
      metadataCloud: { providers: async () => ['deezer'], baseUrl: () => 'https://am/v1/deezer' },
    } as unknown as Deps

    const list = () => listMusicCollections(deps, 'user-1', 'album')
    expect(await list()).toHaveLength(60)
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toHaveLength(24)
    albumCovers.mockClear()
    expect(await list()).toHaveLength(60)
    expect(albumCovers).not.toHaveBeenCalled()
  })

  it('lists playlists without looking for covers', async () => {
    const deps = {
      musicCollectionsRepo: { listLibrary: async () => [summary({ kind: 'playlist', provider: 'netease' })] },
    } as never as Deps
    await expect(listMusicCollections(deps, 'user-1', 'playlist')).resolves.toHaveLength(1)
  })
})

describe('removing a synced playlist', () => {
  it('turns its automatic requests off and keeps the playlist for its connector [spec: music/playlist-auto-download-matched]', async () => {
    const disable = vi.fn(async () => null)
    const setLibraryAdded = vi.fn(async () => undefined)
    const replaceTracks = vi.fn(async () => undefined)
    const deps = {
      musicCollectionsRepo: {
        get: async () => ({ id: 'playlist-1', connectorId: 'connector-1' }),
        setLibraryAdded,
        replaceTracks,
      },
      mediaSubscriptionsRepo: { find: async () => ({ id: 'subscription-1', enabled: true }), disable },
    } as unknown as Deps

    expect(await removeMusicCollection(deps, 'user-1', 'playlist-1')).toBe(true)
    expect(disable).toHaveBeenCalledWith('user-1', 'subscription-1', expect.any(String))
    expect(setLibraryAdded).toHaveBeenCalledWith('user-1', 'playlist-1', null)
    expect(replaceTracks).toHaveBeenCalledWith('playlist-1', [])
  })
})
