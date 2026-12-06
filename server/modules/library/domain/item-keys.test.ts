import { describe, expect, it } from 'vitest'
import { PROVIDERS, platformOfProvider, songAlbumKey, songKey, workMediaKey } from './item-keys'

describe('the keys of songs and of marked works', () => {
  it("keys a music service's song and its album by the service", () => {
    expect(songKey('netease', '186016')).toEqual({ type: 'Audio', provider: 'netease-track', externalId: '186016' })
    expect(songAlbumKey('netease', '18905')).toEqual({
      type: 'MusicAlbum',
      provider: 'netease-album',
      externalId: '18905',
    })
    expect(platformOfProvider('netease-track')).toBe('netease')
    expect(platformOfProvider('netease-album')).toBe('netease')
    expect(platformOfProvider(PROVIDERS.musicbrainzAlbumTrack)).toBeNull()
    expect(platformOfProvider('tmdb-movie')).toBeNull()
  })

  it("reads a marked work's media key from its own id, and no other", () => {
    expect(workMediaKey('Movie', { provider: PROVIDERS.tmdbMovie, externalId: '550' })).toBe('tmdb:movie:550')
    expect(workMediaKey('Series', { provider: PROVIDERS.tmdbTv, externalId: '1399' })).toBe('tmdb:tv:1399')
    expect(workMediaKey('Movie', { provider: PROVIDERS.tmdbMovie, externalId: 'x' })).toBeNull()
    expect(workMediaKey('Movie', { provider: PROVIDERS.imdb, externalId: 'tt0137523' })).toBeNull()
    expect(workMediaKey('MusicAlbum', { provider: PROVIDERS.musicbrainzReleaseGroup, externalId: 'rg' })).toBe(
      'musicbrainz:release-group:rg',
    )
    expect(workMediaKey('Book', { provider: 'openlibrary-work', externalId: 'OL1W' })).toBe('openlibrary:work:OL1W')
  })
})
