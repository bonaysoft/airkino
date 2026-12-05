import { describe, expect, it, vi } from 'vitest'
import { withMusicSearchArtwork } from './music-search-artwork'
import type { MusicProvider } from './ports'
import { MetadataBusyError } from './resource-errors'

const cover = { imageUrl: 'https://covers.test/full', thumbnailUrl: 'https://covers.test/thumb' }
const album = { mediaKey: 'album', title: 'Album', artist: 'Artist', resourceType: 'release-group', coverArt: {} }
const song = { mediaKey: 'song', title: 'Song', artists: ['Artist'], album: { mediaKey: 'album', title: 'Album' } }
const track = {
  mediaKey: 'track',
  albumTitle: 'Album',
  releaseMbid: 'edition',
  artist: 'Artist',
  resourceType: 'recording',
  coverArt: {},
}
const artist = { mediaKey: 'artist', name: 'Artist' }

function fixture() {
  const albumCovers = vi.fn(async () => [cover])
  const artistPhotos = vi.fn(async () => [cover])
  const extendMetadataCooldown = vi.fn(async () => {})
  const getMany = vi.fn(async (): Promise<Record<string, string>> => ({}))
  const providers = vi.fn(async (): Promise<'deezer'[]> => ['deezer'])
  const provider = withMusicSearchArtwork(
    {
      search: async () => ({ results: [album, track, { ...track, releaseMbid: null }] }),
      discover: async () => ({ results: [album] }),
      searchSongs: async () => [song, { ...song, album: null }],
      searchArtists: async () => [artist, { ...artist, name: 'Other artist' }],
    } as unknown as MusicProvider,
    {
      metadataCloud: { providers, baseUrl: () => 'https://airmeta.test/v1/deezer' } as never,
      metadataSettingsRepo: {} as never,
      instanceSettingsRepo: { getMany, extendMetadataCooldown } as never,
      musicArtwork: { albumCovers, artistPhotos },
    },
  )
  return { provider, albumCovers, artistPhotos, getMany, extendMetadataCooldown, providers }
}

describe('search-only artwork batching', () => {
  it('carries search and discovery covers without making details calls', async () => {
    const { provider, albumCovers, artistPhotos } = fixture()
    await expect(provider.search({} as never, {} as never)).resolves.toMatchObject({
      results: [{ coverArt: { frontUrl: cover.imageUrl } }, track, { ...track, releaseMbid: null }],
    })
    await expect(provider.discover({} as never, {} as never)).resolves.toEqual({ results: [album] })
    await expect(provider.searchArtists({} as never, 'artist', 1)).resolves.toMatchObject([
      { photoUrl: cover.thumbnailUrl },
      { name: 'Other artist' },
    ])
    await expect(provider.searchSongs({} as never, 'song', 1)).resolves.toMatchObject([
      { coverUrl: cover.thumbnailUrl },
      { album: null },
    ])
    expect(albumCovers).toHaveBeenCalledTimes(2)
    expect(artistPhotos).toHaveBeenCalledOnce()
  })

  it('skips unavailable sources, empty artwork lists and cooldowns', async () => {
    const { provider, getMany, providers, albumCovers } = fixture()
    await provider.search({} as never, {} as never, 0)
    providers.mockResolvedValueOnce([])
    await provider.search({} as never, {} as never)
    getMany.mockResolvedValueOnce({ metadata_busy_until: String(Date.now() + 1000) })
    await provider.search({} as never, {} as never)
    expect(albumCovers).not.toHaveBeenCalled()
  })

  it('records 429s and returns the search data after optional artwork errors', async () => {
    const { provider, albumCovers, extendMetadataCooldown } = fixture()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      albumCovers.mockRejectedValueOnce(new MetadataBusyError(30)).mockRejectedValueOnce(new Error('down'))
      await expect(provider.search({} as never, {} as never)).resolves.toMatchObject({
        results: [album, track, { ...track, releaseMbid: null }],
      })
      await expect(provider.search({} as never, {} as never)).resolves.toMatchObject({
        results: [album, track, { ...track, releaseMbid: null }],
      })
      expect(extendMetadataCooldown).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })
})
