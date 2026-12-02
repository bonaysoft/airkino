import type { MusicCollectionDetails, MusicFavoriteTrackInput } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { removeFavoriteSong, saveMusicAlbum, setFavoriteSong } from './music-library'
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
                downloadStatus: 'unknown',
                downloadReason: null,
                downloadProviderCode: null,
                downloadCheckedAt: null,
                downloadRecord: null,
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
    downloadRecordsRepo: { listByResourceKeys: async () => [] },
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
