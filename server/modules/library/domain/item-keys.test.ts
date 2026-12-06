import { describe, expect, it } from 'vitest'
import {
  catalogKeyOf,
  mediaKeyOfIds,
  PROVIDERS,
  platformOfProvider,
  songAlbumKey,
  songKey,
  workMediaKey,
} from './item-keys'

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

const MBID = 'b1392450-e666-3926-a536-22c65f834433'

describe('the catalog key of a work, and the work of an item', () => {
  it('names the item each kind of media key is', () => {
    expect(catalogKeyOf('tmdb:movie:603')).toEqual({ type: 'Movie', provider: PROVIDERS.tmdbMovie, externalId: '603' })
    expect(catalogKeyOf('tmdb:tv:95396')).toEqual({ type: 'Series', provider: PROVIDERS.tmdbTv, externalId: '95396' })
    expect(catalogKeyOf(`musicbrainz:release-group:${MBID}`)).toMatchObject({ type: 'MusicAlbum', externalId: MBID })
    expect(catalogKeyOf(`musicbrainz:release:${MBID}`)).toEqual({
      type: 'MusicAlbum',
      provider: PROVIDERS.musicbrainzRelease,
      externalId: MBID,
    })
    expect(catalogKeyOf(`musicbrainz:recording:${MBID}`)).toEqual({
      type: 'Audio',
      provider: PROVIDERS.musicbrainzRecording,
      externalId: MBID,
    })
    expect(catalogKeyOf(`musicbrainz:artist:${MBID}`)).toMatchObject({ type: 'MusicArtist', externalId: MBID })
    expect(catalogKeyOf('openlibrary:work:OL893415W')).toMatchObject({ type: 'Book', externalId: 'OL893415W' })
    expect(catalogKeyOf('spotify:track:1')).toBeNull()
  })

  it('reads the media key back from an item’s ids, and none from ids no key names', () => {
    const ids = (provider: string, externalId: string) => [{ provider, externalId }]
    expect(mediaKeyOfIds('Movie', ids(PROVIDERS.tmdbMovie, '603'))).toBe('tmdb:movie:603')
    expect(mediaKeyOfIds('Series', ids(PROVIDERS.tmdbTv, '95396'))).toBe('tmdb:tv:95396')
    expect(mediaKeyOfIds('MusicArtist', ids(PROVIDERS.musicbrainzArtist, MBID))).toBe(`musicbrainz:artist:${MBID}`)
    expect(mediaKeyOfIds('MusicAlbum', ids(PROVIDERS.musicbrainzReleaseGroup, MBID))).toBe(
      `musicbrainz:release-group:${MBID}`,
    )
    expect(mediaKeyOfIds('Audio', ids(PROVIDERS.musicbrainzRecording, MBID))).toBe(`musicbrainz:recording:${MBID}`)
    expect(mediaKeyOfIds('AudioBook', ids(`${PROVIDERS.openLibraryWork}-audiobook`, 'OL893415W'))).toBe(
      'openlibrary:work:OL893415W',
    )
    expect(mediaKeyOfIds('Book', ids('elsewhere', '1'))).toBeNull()
    expect(mediaKeyOfIds('Audio', [])).toBeNull()
    expect(mediaKeyOfIds('Season', [])).toBeNull()
  })
})
