import type { MusicAlbumSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { findAlbumArtwork, withMusicArtwork } from './music-artwork'
import type { MusicArtworkRecord, MusicArtworkRepo, MusicProvider } from './ports'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000
const ART = { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }

function memoryRepo(initial: MusicArtworkRecord[] = []) {
  const rows = new Map(initial.map((row) => [row.key, row]))
  const repo: MusicArtworkRepo = {
    async find(keys) {
      return new Map(keys.flatMap((key) => (rows.has(key) ? [[key, rows.get(key) as MusicArtworkRecord]] : [])))
    },
    async save(records) {
      for (const record of records) rows.set(record.key, record)
    },
  }
  return { repo, rows }
}

function depsWith(repo: MusicArtworkRepo, listed = ['deezer'], answers: unknown[] = [ART]) {
  const albumCovers = vi.fn(async (albums: unknown[]) => albums.map((_, index) => answers[index]))
  return {
    albumCovers,
    deps: {
      musicArtworkRepo: repo,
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
  it('looks an album up once and keeps the match, and keeps a miss so it is not asked again soon', async () => {
    const { repo, rows } = memoryRepo()
    const { deps, albumCovers } = depsWith(repo, ['deezer'], [ART, null])
    const miss = { ...query, key: 'musicbrainz:release-group:none' }
    const found = await findAlbumArtwork(deps, [query, miss], NOW)
    expect(found).toEqual(new Map([[query.key, ART]]))
    expect(rows.get(miss.key)).toMatchObject({ imageUrl: null, checkedAt: NOW })

    await findAlbumArtwork(deps, [query, miss], NOW + DAY)
    expect(albumCovers).toHaveBeenCalledTimes(1)
  })

  it('looks a miss up again after a week and a match after a month, serving the kept match meanwhile', async () => {
    const { repo } = memoryRepo([
      { key: query.key, ...ART, checkedAt: NOW - 31 * DAY },
      { key: 'musicbrainz:release-group:none', imageUrl: null, thumbnailUrl: null, checkedAt: NOW - 8 * DAY },
    ])
    const { deps, albumCovers } = depsWith(repo, ['deezer'], [undefined, null])
    const found = await findAlbumArtwork(deps, [query, { ...query, key: 'musicbrainz:release-group:none' }], NOW)
    expect(albumCovers.mock.calls[0]?.[0]).toHaveLength(2)
    expect(found.get(query.key)).toEqual(ART)
  })

  it('serves only what it keeps when AirMeta does not list Deezer or cannot answer', async () => {
    const { repo } = memoryRepo()
    const unlisted = depsWith(repo, ['musicbrainz'])
    await expect(findAlbumArtwork(unlisted.deps, [query], NOW)).resolves.toEqual(new Map())
    expect(unlisted.albumCovers).not.toHaveBeenCalled()

    const failing = depsWith(repo)
    failing.albumCovers.mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(findAlbumArtwork(failing.deps, [query], NOW)).resolves.toEqual(new Map())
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
    const { repo } = memoryRepo()
    const { deps } = depsWith(repo, ['deezer'], [ART, null])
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
      artist: async () => ({ name: 'Radiohead', albums: [album] }),
    } as unknown as MusicProvider
    const { repo } = memoryRepo()
    const { deps, albumCovers } = depsWith(repo, ['deezer'], [ART, ART])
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
    const { repo, rows } = memoryRepo()
    const { deps, albumCovers } = depsWith(repo, ['deezer'], [ART, null])
    const artistPhotos = vi.fn(async (artists: unknown[]) => artists.map((_, index) => (index === 0 ? ART : null)))
    const provider = withMusicArtwork(inner, { ...deps, musicArtwork: { albumCovers, artistPhotos } as never })

    const artists = await provider.searchArtists({} as never, 'radiohead')
    expect(artists.map((item) => item.photoUrl)).toEqual([ART.thumbnailUrl, null])
    expect(artistPhotos).toHaveBeenCalledTimes(1)
    expect(artistPhotos.mock.calls[0]?.[0]).toEqual([
      { key: 'deezer:artist-name:radiohead', name: 'Radiohead' },
      { key: 'deezer:artist-name:nobody', name: 'Nobody' },
    ])
    // A name's answer is kept apart from the artist page's, which is kept under the MusicBrainz key.
    expect(rows.has('musicbrainz:artist:Radiohead')).toBe(false)

    const songs = await provider.searchSongs({} as never, 'radiohead')
    expect(songs.map((item) => item.coverUrl)).toEqual([ART.thumbnailUrl, ART.thumbnailUrl, null, 'caa-500'])
    expect(albumCovers).toHaveBeenCalledTimes(1)
    expect(albumCovers.mock.calls[0]?.[0]).toEqual([
      query,
      { key: 'musicbrainz:release-group:other', title: 'Other', artist: 'Radiohead' },
    ])
  })
})
