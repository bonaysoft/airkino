import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { withComposedMusicSearch } from './music-search'
import type { MusicProvider, MusicSourceTargets } from './ports'

const baseUrl = 'https://airmeta.test/v1/musicbrainz'
const targets = { musicbrainz: { baseUrl, language: 'en' } } as MusicSourceTargets
const input = { q: 'Artist', page: 1, pageSize: 20 }

describe('composed music search source settings', () => {
  it('uses search only while the source is managed and Deezer is listed', async () => {
    const provider = {
      details: vi.fn(),
      search: vi.fn(),
      searchArtists: vi.fn(),
      searchSongs: vi.fn(),
    } as unknown as MusicProvider
    const search = { albums: vi.fn(), artists: vi.fn(), songs: vi.fn() }
    const providers = vi.fn().mockResolvedValue(['deezer'])
    const deps = { metadataCloud: { baseUrl: () => baseUrl, providers } } as unknown as Deps
    const composed = withComposedMusicSearch(provider, search, deps, baseUrl)
    const options = { signal: new AbortController().signal }
    await composed.search(targets, input, 5, options)
    await composed.searchArtists(targets, 'Artist')
    await composed.searchSongs(targets, 'Song')
    expect(search.albums).toHaveBeenCalledExactlyOnceWith(input, options)
    expect(search.artists).toHaveBeenCalledExactlyOnceWith('Artist', undefined)
    expect(search.songs).toHaveBeenCalledExactlyOnceWith('Song', undefined)
    expect(composed.details).toBe(provider.details)
    const custom = { ...targets, musicbrainz: { ...targets.musicbrainz, baseUrl: 'https://musicbrainz.org/ws/2' } }
    await composed.search(custom, input)
    await composed.searchArtists(custom, 'Artist')
    await composed.searchSongs(custom, 'Song')
    expect(provider.search).toHaveBeenCalledExactlyOnceWith(custom, input, undefined, undefined)
    expect(provider.searchArtists).toHaveBeenCalledExactlyOnceWith(custom, 'Artist', undefined, undefined)
    expect(provider.searchSongs).toHaveBeenCalledExactlyOnceWith(custom, 'Song', undefined, undefined)
    providers.mockResolvedValue([])
    await expect(composed.search(targets, input)).rejects.toMatchObject({ code: 'MUSIC_SEARCH_UNAVAILABLE' })
    expect(search.albums).toHaveBeenCalledTimes(1)
  })
})
