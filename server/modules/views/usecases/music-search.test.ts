import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { musicSearch } from './music-search'

const input = { q: 'Artist', page: 1, pageSize: 20 }

describe('composed music search', () => {
  it('searches all three catalogues without reading the provider connection', async () => {
    const composedMusicSearch = { albums: vi.fn(), artists: vi.fn(), songs: vi.fn() }
    const findEnabled = vi.fn()
    const deps = { composedMusicSearch, mediaSourcesRepo: { findEnabled } } as unknown as Deps
    const options = { signal: new AbortController().signal }
    const search = musicSearch(deps, options)
    await search.albums(input)
    await search.artists('Artist')
    await search.songs('Song')
    expect(composedMusicSearch.albums).toHaveBeenCalledExactlyOnceWith(input, options)
    expect(composedMusicSearch.artists).toHaveBeenCalledExactlyOnceWith('Artist', options)
    expect(composedMusicSearch.songs).toHaveBeenCalledExactlyOnceWith('Song', options)
    expect(findEnabled).not.toHaveBeenCalled()
  })
})
