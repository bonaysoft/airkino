import type { MusicAlbumSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { findAlbumArtwork, findArtistPhotos, withMusicArtwork } from './music-artwork'
import type { MusicProvider } from './ports'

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
