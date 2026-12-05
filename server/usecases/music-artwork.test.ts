import type { MusicAlbumSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import {
  ARTWORK_FOUND_TTL_MS,
  ARTWORK_MISSING_RETRY_MS,
  findAlbumArtwork,
  findArtistPhotos,
  withMusicArtwork,
} from './music-artwork'
import type { InstanceSettingsRepo, MusicArtworkRecord, MusicArtworkRepo, MusicProvider } from './ports'
import { MetadataBusyError } from './resource-errors'

const ART = { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }

function depsWith(listed = ['deezer'], answers: unknown[] = [ART]) {
  const albumCovers = vi.fn(async (albums: unknown[]) => albums.map((_, index) => answers[index]))
  return {
    albumCovers,
    deps: {
      musicArtwork: { albumCovers, artistPhotos: vi.fn() } as never,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta/v1/${provider}`,
        providers: async () => listed,
        batch: async () => [],
      } as never,
    },
  }
}

const query = { key: 'musicbrainz:release-group:ok', title: 'OK Computer', artist: 'Radiohead' }

describe('music artwork', () => {
  it('asks Deezer through AirMeta on every read, each album once, and keeps no copy', async () => {
    const { deps, albumCovers } = depsWith(['deezer'], [ART, null])
    const miss = { ...query, key: 'musicbrainz:release-group:none' }
    const found = await findAlbumArtwork(deps, [query, miss, query])
    expect(found).toEqual(new Map([[query.key, ART]]))
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([query, miss])

    await findAlbumArtwork(deps, [query, miss])
    expect(albumCovers).toHaveBeenCalledTimes(2)
  })

  it('asks about every album on a page, however long, in one call', async () => {
    const { deps, albumCovers } = depsWith()
    const albums = Array.from({ length: 120 }, (_, index) => ({ ...query, key: `album-${index}` }))
    await findAlbumArtwork(deps, albums)
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual(albums)
  })

  it('finds nothing when AirMeta does not list Deezer or cannot answer', async () => {
    const unlisted = depsWith(['musicbrainz'])
    await expect(findAlbumArtwork(unlisted.deps, [query])).resolves.toEqual(new Map())
    expect(unlisted.albumCovers).not.toHaveBeenCalled()

    const failing = depsWith()
    failing.albumCovers.mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(findAlbumArtwork(failing.deps, [query])).resolves.toEqual(new Map())
  })

  it("puts Deezer's cover in front of the Cover Art Archive's on catalogue albums, keeping the rest", async () => {
    const album = {
      mediaKey: query.key,
      resourceType: 'release-group',
      releaseGroupMbid: 'ok',
      title: 'OK Computer',
      artist: 'Radiohead',
      coverArt: { frontUrl: 'caa', frontThumbnailUrl: 'caa-500', backUrl: 'back', backThumbnailUrl: null },
    } as MusicAlbumSearchItem
    const other = { ...album, mediaKey: 'musicbrainz:release-group:kid', releaseGroupMbid: 'kid', title: 'Kid A' }
    const inner = {
      discover: async () => ({ results: [album, other], page: 1, totalPages: 1, totalResults: 2 }),
    } as unknown as MusicProvider
    const { deps } = depsWith(['deezer'], [ART, null])
    const page = await withMusicArtwork(inner, deps).discover({} as never, {} as never)
    expect(page.results[0]?.coverArt).toEqual({
      frontUrl: ART.imageUrl,
      frontThumbnailUrl: ART.thumbnailUrl,
      backUrl: 'back',
      backThumbnailUrl: null,
    })
    expect(page.results[1]?.coverArt.frontUrl).toBe('caa')
  })

  it("covers search results, an album, an artist's albums, and a song by its release", async () => {
    const album = {
      mediaKey: query.key,
      resourceType: 'release-group',
      releaseGroupMbid: 'ok',
      title: 'OK Computer',
      artist: 'Radiohead',
      coverArt: { frontUrl: 'caa', frontThumbnailUrl: 'caa-500', backUrl: null, backThumbnailUrl: null },
    } as MusicAlbumSearchItem
    const song = {
      mediaKey: 'musicbrainz:recording:airbag',
      resourceType: 'recording',
      releaseMbid: 'okrel',
      albumTitle: 'OK Computer',
      artist: 'Radiohead',
      coverArt: album.coverArt,
    }
    const loose = { ...song, mediaKey: 'musicbrainz:recording:loose', albumTitle: null }
    const inner = {
      search: async () => ({ results: [album, song, loose], page: 1, totalPages: 1, totalResults: 3 }),
      details: async () => album,
      album: async () => ({ ...album, genres: [], preferredEditionKey: 'musicbrainz:release:okrel' }),
      artist: async () => ({ name: 'Radiohead', albums: [album] }),
    } as unknown as MusicProvider
    const { deps, albumCovers } = depsWith(['deezer'], [ART, ART])
    const provider = withMusicArtwork(inner, deps)

    const page = await provider.search({} as never, {} as never)
    expect(page.results.map((item) => item.coverArt.frontUrl)).toEqual([ART.imageUrl, ART.imageUrl, 'caa'])
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([
      query,
      { key: 'musicbrainz:release:okrel', title: 'OK Computer', artist: 'Radiohead' },
    ])
    await expect(provider.details({} as never, query.key)).resolves.toMatchObject({
      coverArt: { frontUrl: ART.imageUrl },
    })
    await expect(provider.album({} as never, query.key)).resolves.toMatchObject({
      coverArt: { frontUrl: ART.imageUrl },
      preferredEditionKey: 'musicbrainz:release:okrel',
    })
    const artist = await provider.artist({} as never, 'musicbrainz:artist:rh')
    expect(artist.albums[0]?.coverArt.frontThumbnailUrl).toBe(ART.thumbnailUrl)
  })

  it('gives found artists their photo by name and found songs their album cover, one lookup each [spec: music/search-artists-songs]', async () => {
    const artist = (name: string) => ({
      mediaKey: `musicbrainz:artist:${name}`,
      name,
      type: null,
      country: null,
      disambiguation: null,
      photoUrl: null,
    })
    const song = (title: string, album: { mediaKey: string; title: string; releaseYear: null } | null) => ({
      mediaKey: `musicbrainz:recording:${title}`,
      title,
      artists: ['Radiohead'],
      durationMs: null,
      disambiguation: null,
      album,
      coverUrl: album ? 'caa-500' : null,
    })
    const ok = { mediaKey: query.key, title: 'OK Computer', releaseYear: null }
    const inner = {
      searchArtists: async () => [artist('Radiohead'), artist('Nobody')],
      searchSongs: async () => [
        song('Airbag', ok),
        song('Lucky', ok),
        song('Demo', null),
        song('Other', { ...ok, mediaKey: 'musicbrainz:release-group:other', title: 'Other' }),
      ],
    } as unknown as MusicProvider
    const { deps, albumCovers } = depsWith(['deezer'], [ART, null])
    const artistPhotos = vi.fn(async (artists: unknown[]) => artists.map((_, index) => (index === 0 ? ART : null)))
    const provider = withMusicArtwork(inner, { ...deps, musicArtwork: { albumCovers, artistPhotos } as never })

    const artists = await provider.searchArtists({} as never, 'radiohead')
    expect(artists.map((item) => item.photoUrl)).toEqual([ART.thumbnailUrl, null])
    expect(artistPhotos).toHaveBeenCalledTimes(1)
    expect(artistPhotos.mock.calls[0]?.[0]).toEqual([
      { key: 'deezer:artist-name:radiohead', name: 'Radiohead', mbid: null },
      { key: 'deezer:artist-name:nobody', name: 'Nobody', mbid: null },
    ])

    const songs = await provider.searchSongs({} as never, 'radiohead')
    expect(songs.map((item) => item.coverUrl)).toEqual([ART.thumbnailUrl, ART.thumbnailUrl, null, 'caa-500'])
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([
      query,
      { key: 'musicbrainz:release-group:other', title: 'Other', artist: 'Radiohead' },
    ])
  })

  it("takes an artist's photo from Deezer, and from fanart.tv only for an artist Deezer has none of [spec: music/artist-photo-deezer-first]", async () => {
    const { deps } = depsWith(['deezer', 'fanart'])
    const artistPhotos = vi.fn(async (artists: unknown[]) => artists.map((_, index) => (index === 0 ? ART : null)))
    const fanartArtist = vi.fn(async (_target: unknown, mbid: string) => ({
      backgroundUrl: null,
      photoUrl: `https://fanart/${mbid}.jpg`,
    }))
    const photos = await findArtistPhotos(
      {
        ...deps,
        musicArtwork: { albumCovers: vi.fn(), artistPhotos } as never,
        metadataSettingsRepo: { listAddons: async () => [] } as never,
        metadataAddons: { fanartArtist } as never,
      },
      [
        { key: 'musicbrainz:artist:drake', name: 'Drake', mbid: 'drake' },
        { key: 'musicbrainz:artist:nobody', name: 'Nobody', mbid: 'nobody' },
        { key: 'musicbrainz:artist:unknown', name: 'Unknown' },
      ],
    )
    expect(photos.get('musicbrainz:artist:drake')).toEqual(ART)
    expect(photos.get('musicbrainz:artist:nobody')).toEqual({
      imageUrl: 'https://fanart/nobody.jpg',
      thumbnailUrl: 'https://fanart/nobody.jpg',
    })
    expect(photos.has('musicbrainz:artist:unknown')).toBe(false)
    expect(fanartArtist).toHaveBeenCalledTimes(1)
    expect(fanartArtist.mock.calls[0]?.[1]).toBe('nobody')
  })

  it('reads no fanart.tv photo while fanart.tv is off', async () => {
    const { deps } = depsWith(['deezer'])
    const fanartArtist = vi.fn()
    const photos = await findArtistPhotos(
      {
        ...deps,
        musicArtwork: { albumCovers: vi.fn(), artistPhotos: async () => [null] } as never,
        metadataSettingsRepo: { listAddons: async () => [] } as never,
        metadataAddons: { fanartArtist } as never,
      },
      [{ key: 'musicbrainz:artist:nobody', name: 'Nobody', mbid: 'nobody' }],
    )
    expect(photos.size).toBe(0)
    expect(fanartArtist).not.toHaveBeenCalled()
  })
})

it('limits artwork reads to displayed music results', async () => {
  const coverArt = { frontUrl: null, frontThumbnailUrl: null, backUrl: null, backThumbnailUrl: null }
  const albums = ['OK Computer', 'The Bends'].map((title) => ({
    mediaKey: title,
    resourceType: 'release-group',
    title,
    artist: 'Radiohead',
    coverArt,
  }))
  const artists = ['Radiohead', 'Other'].map((name) => ({ mediaKey: name, name, photoUrl: null }))
  const songs = albums.map((album) => ({ album, artists: ['Radiohead'], coverUrl: null }))
  const inner = {
    search: async () => ({ results: albums, totalResults: albums.length }),
    searchArtists: async () => artists,
    searchSongs: async () => songs,
  } as unknown as MusicProvider
  const { deps, albumCovers } = depsWith()
  const artistPhotos = vi.fn(async () => [ART])
  const provider = withMusicArtwork(inner, { ...deps, musicArtwork: { albumCovers, artistPhotos } as never })

  const albumPage = await provider.search({} as never, { q: 'radiohead', page: 1, pageSize: 20 }, 1)
  expect(albumPage.results.map((item) => item.coverArt.frontUrl)).toEqual([ART.imageUrl, null])
  expect((await provider.searchArtists({} as never, 'radiohead', 1)).map((item) => item.photoUrl)).toEqual([
    ART.thumbnailUrl,
    null,
  ])
  expect((await provider.searchSongs({} as never, 'radiohead', 1)).map((item) => item.coverUrl)).toEqual([
    ART.thumbnailUrl,
    null,
  ])
  expect(albumCovers.mock.calls.map(([items]) => items.length)).toEqual([1, 1])
  expect(artistPhotos).toHaveBeenCalledWith([{ name: 'Radiohead', key: 'deezer:artist-name:radiohead', mbid: null }])
})

function memoryArtworkRepo(seed: MusicArtworkRecord[] = []): {
  repo: MusicArtworkRepo
  rows: Map<string, MusicArtworkRecord>
} {
  const rows = new Map(seed.map((record) => [record.subjectKey, record]))
  return {
    rows,
    repo: {
      async find(keys) {
        const result = new Map<string, MusicArtworkRecord>()
        for (const key of keys) {
          const row = rows.get(key)
          if (row) result.set(key, row)
        }
        return result
      },
      async save(records) {
        for (const record of records) rows.set(record.subjectKey, record)
      },
    },
  }
}

describe('kept music artwork [spec: music/artwork-kept]', () => {
  const NOW = Date.UTC(2026, 11, 5, 12)
  const okKey = 'musicbrainz:release-group:ok'
  const kidKey = 'musicbrainz:release-group:kid'
  const noneKey = 'musicbrainz:release-group:none'
  const kidArt = { imageUrl: 'https://cdn/kid-1000.jpg', thumbnailUrl: 'https://cdn/kid-500.jpg' }

  it('serves kept album covers with 0 AirMeta reads and resolves only unknown ones in one batch', async () => {
    const { repo, rows } = memoryArtworkRepo([
      {
        subjectKey: okKey,
        status: 'found',
        imageUrl: ART.imageUrl,
        thumbnailUrl: ART.thumbnailUrl,
        checkedAt: NOW - 1000,
        expiresAt: NOW + ARTWORK_FOUND_TTL_MS,
      },
    ])
    const albumCovers = vi.fn(async (albums: { key: string }[]) =>
      albums.map((album) => (album.key === kidKey ? kidArt : null)),
    )
    const providers = vi.fn(async () => ['deezer'])
    const deps = {
      musicArtworkRepo: repo,
      musicArtwork: { albumCovers, artistPhotos: vi.fn() } as never,
      metadataCloud: { baseUrl: (p: string) => `https://airmeta/v1/${p}`, providers, batch: async () => [] } as never,
    }
    const albums = [
      { key: okKey, title: 'OK Computer', artist: 'Radiohead' },
      { key: kidKey, title: 'Kid A', artist: 'Radiohead' },
      { key: noneKey, title: 'No Cover', artist: 'Radiohead' },
    ]

    const first = await findAlbumArtwork(deps, albums, false, { now: NOW })
    expect(first).toEqual(
      new Map([
        [okKey, ART],
        [kidKey, kidArt],
      ]),
    )
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([albums[1], albums[2]])
    expect(rows.get(kidKey)).toMatchObject({ status: 'found', imageUrl: kidArt.imageUrl })
    expect(rows.get(noneKey)).toMatchObject({
      status: 'missing',
      imageUrl: null,
      expiresAt: NOW + ARTWORK_MISSING_RETRY_MS,
    })

    // Second read: every item (found and missing) is kept, so AirMeta is not even asked for providers.
    albumCovers.mockClear()
    providers.mockClear()
    const second = await findAlbumArtwork(deps, albums, false, { now: NOW + 60_000 })
    expect(second).toEqual(first)
    expect(albumCovers).not.toHaveBeenCalled()
    expect(providers).not.toHaveBeenCalled()

    // Once the missing item's retry time passes, only that item is checked again.
    albumCovers.mockResolvedValueOnce([kidArt])
    const retried = await findAlbumArtwork(deps, albums, false, { now: NOW + ARTWORK_MISSING_RETRY_MS })
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([albums[2]])
    expect(retried.get(noneKey)).toEqual(kidArt)
  })

  it('does not save transient failures as missing and keeps stale artwork when a refresh fails', async () => {
    const staleKey = 'musicbrainz:release-group:stale'
    const transientKey = 'musicbrainz:release-group:transient'
    const { repo, rows } = memoryArtworkRepo([
      {
        subjectKey: staleKey,
        status: 'found',
        imageUrl: ART.imageUrl,
        thumbnailUrl: ART.thumbnailUrl,
        checkedAt: NOW - ARTWORK_FOUND_TTL_MS - 1000,
        expiresAt: NOW - 1000,
      },
    ])
    const albumCovers = vi.fn(async () => [undefined, undefined])
    const deps = {
      musicArtworkRepo: repo,
      musicArtwork: { albumCovers, artistPhotos: vi.fn() } as never,
      metadataCloud: {
        baseUrl: (p: string) => `https://airmeta/v1/${p}`,
        providers: async () => ['deezer'],
        batch: async () => [],
      } as never,
    }
    const found = await findAlbumArtwork(
      deps,
      [
        { key: staleKey, title: 'Stale', artist: 'Radiohead' },
        { key: transientKey, title: 'Busy', artist: 'Radiohead' },
      ],
      false,
      { now: NOW },
    )
    expect(found.get(staleKey)).toEqual(ART)
    expect(rows.has(transientKey)).toBe(false)
  })

  it('keeps resolved artist photos (Deezer, fanart fallback, and missing) and records cooldown on fanart 429', async () => {
    const { repo, rows } = memoryArtworkRepo()
    const artistPhotos = vi.fn(async (artists: { key: string }[]) =>
      artists.map((artist) => (artist.key === 'musicbrainz:artist:deezer' ? ART : null)),
    )
    const fanartArtist = vi.fn(async (_target: unknown, mbid: string) => {
      if (mbid === 'fanart') return { backgroundUrl: null, photoUrl: 'https://fanart/fanart.jpg' }
      if (mbid === 'busy') throw new MetadataBusyError(90)
      return { backgroundUrl: null, photoUrl: null }
    })
    const extendMetadataCooldown = vi.fn(async () => undefined)
    const deps = {
      musicArtworkRepo: repo,
      musicArtwork: { albumCovers: vi.fn(), artistPhotos } as never,
      metadataCloud: {
        baseUrl: (p: string) => `https://airmeta/v1/${p}`,
        providers: async () => ['deezer', 'fanart'],
        batch: async () => [],
      } as never,
      metadataSettingsRepo: { listAddons: async () => [] } as never,
      metadataAddons: { fanartArtist } as never,
      instanceSettingsRepo: { getMany: async () => ({}), extendMetadataCooldown } as unknown as InstanceSettingsRepo,
    }
    const artists = [
      { key: 'musicbrainz:artist:deezer', name: 'Deezer Artist', mbid: 'deezer' },
      { key: 'musicbrainz:artist:fanart', name: 'Fanart Artist', mbid: 'fanart' },
      { key: 'musicbrainz:artist:nobody', name: 'Nobody', mbid: 'nobody' },
      { key: 'musicbrainz:artist:busy', name: 'Busy', mbid: 'busy' },
    ]

    const first = await findArtistPhotos(deps, artists, NOW)
    expect(first.get('musicbrainz:artist:deezer')).toEqual(ART)
    expect(first.get('musicbrainz:artist:fanart')).toEqual({
      imageUrl: 'https://fanart/fanart.jpg',
      thumbnailUrl: 'https://fanart/fanart.jpg',
    })
    expect(first.has('musicbrainz:artist:nobody')).toBe(false)
    expect(rows.get('musicbrainz:artist:nobody')).toMatchObject({
      status: 'missing',
      expiresAt: NOW + ARTWORK_MISSING_RETRY_MS,
    })
    // Fanart 429 must record cooldown and must NOT falsely remember the artist as missing.
    expect(extendMetadataCooldown).toHaveBeenCalledWith(NOW + 90_000, NOW)
    expect(rows.has('musicbrainz:artist:busy')).toBe(false)

    // Repeat for the three kept artists: 0 Deezer reads and 0 fanart reads.
    artistPhotos.mockClear()
    fanartArtist.mockClear()
    const second = await findArtistPhotos(deps, artists.slice(0, 3), NOW + 1000)
    expect(second.get('musicbrainz:artist:deezer')).toEqual(ART)
    expect(second.get('musicbrainz:artist:fanart')?.imageUrl).toBe('https://fanart/fanart.jpg')
    expect(second.has('musicbrainz:artist:nobody')).toBe(false)
    expect(artistPhotos).not.toHaveBeenCalled()
    expect(fanartArtist).not.toHaveBeenCalled()
  })

  it('skips album cover lookups on artist() when resolveCovers is false', async () => {
    const album = {
      mediaKey: okKey,
      resourceType: 'release-group',
      releaseGroupMbid: 'ok',
      title: 'OK Computer',
      artist: 'Radiohead',
      coverArt: { frontUrl: 'caa', frontThumbnailUrl: 'caa-500', backUrl: null, backThumbnailUrl: null },
    } as MusicAlbumSearchItem
    const inner = { artist: async () => ({ name: 'Radiohead', albums: [album] }) } as unknown as MusicProvider
    const { deps, albumCovers } = depsWith(['deezer'], [ART])
    const provider = withMusicArtwork(inner, deps)
    const artist = await provider.artist({} as never, 'musicbrainz:artist:rh', { resolveCovers: false })
    expect(artist.albums[0]?.coverArt.frontUrl).toBe('caa')
    expect(albumCovers).not.toHaveBeenCalled()
  })
})

it('serves kept artwork without starting a second cold lookup while the lane is held', async () => {
  const { deps, albumCovers } = depsWith()
  const { repo } = memoryArtworkRepo([])
  const dispatchLanesRepo = {
    acquire: vi.fn(async (key: string, leaseOwner: string, updatedAt: string, leaseExpiresAt: string) => ({
      acquired: false,
      lane: { key, leaseOwner, updatedAt, leaseExpiresAt, nextAllowedAt: null },
    })),
    release: vi.fn(),
  }
  expect(await findAlbumArtwork({ ...deps, musicArtworkRepo: repo, dispatchLanesRepo }, [query])).toEqual(new Map())
  expect(albumCovers).not.toHaveBeenCalled()
})

it('rechecks the store under the lease and returns artwork saved by the prior holder', async () => {
  const { deps, albumCovers } = depsWith()
  const { repo } = memoryArtworkRepo([])
  const release = vi.fn()
  const dispatchLanesRepo = {
    acquire: vi.fn(async (key: string, leaseOwner: string, updatedAt: string, leaseExpiresAt: string) => {
      const now = Date.now()
      await repo.save(
        [{ subjectKey: query.key, status: 'found', ...ART, checkedAt: now, expiresAt: now + ARTWORK_FOUND_TTL_MS }],
        now,
      )
      return { acquired: true, lane: { key, leaseOwner, updatedAt, leaseExpiresAt, nextAllowedAt: null } }
    }),
    release,
  }
  expect(await findAlbumArtwork({ ...deps, musicArtworkRepo: repo, dispatchLanesRepo }, [query])).toEqual(
    new Map([[query.key, ART]]),
  )
  expect(release).toHaveBeenCalledTimes(1)
  expect(albumCovers).not.toHaveBeenCalled()
})
