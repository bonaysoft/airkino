import { MusicProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import { describe, expect, it, vi } from 'vitest'
import { createAirMetaArtistAlbums } from './airmeta-artist-albums'

const origin = 'https://airmeta.test'
const mbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const kidA = 'b1392450-e666-3926-a536-22c65f834433'
const discography = {
  artist: { mbid, name: 'Radiohead', imageUrl: 'https://cdn.test/radiohead.jpg', deezerId: '399' },
  items: [
    {
      releaseGroup: kidA,
      title: 'Kid A',
      primaryType: 'Album',
      secondaryTypes: [],
      appearance: false,
      listenCount: 15086135,
      firstReleaseDate: '2000-10-02',
      artist: 'Radiohead',
      imageUrl: 'https://cdn.test/kid-a-xl.jpg',
      thumbnailUrl: null,
      fallbackImageUrl: 'https://coverartarchive.org/release-group/kid-a/front-250',
      coverSource: 'deezer',
      deezer: { albumId: '1' },
    },
    {
      releaseGroup: 'c3a58e2b-4b9c-3a8d-9a8e-2f1c8c1b3d10',
      title: 'Airbag / How Am I Driving?',
      primaryType: 'EP',
      secondaryTypes: [],
      appearance: false,
      listenCount: null,
      firstReleaseDate: null,
      artist: 'Radiohead',
      imageUrl: null,
      thumbnailUrl: null,
      fallbackImageUrl: null,
      coverSource: null,
      deezer: null,
    },
    {
      releaseGroup: '5d5c1f7c-4a7b-4f43-9a55-3f0f6b8c3f11',
      title: 'I Might Be Wrong: Live Recordings',
      primaryType: 'Album',
      secondaryTypes: ['Live'],
      appearance: false,
      listenCount: 120,
      firstReleaseDate: '2001-11-12',
      artist: 'Radiohead',
      imageUrl: null,
      thumbnailUrl: null,
      fallbackImageUrl: null,
      coverSource: null,
      deezer: null,
    },
    {
      releaseGroup: '6e6d2f8d-5b8c-4054-8b66-4f1f7c9d4a22',
      title: 'Help!',
      primaryType: null,
      secondaryTypes: ['Compilation'],
      appearance: true,
      listenCount: null,
      firstReleaseDate: '1995-09-09',
      artist: 'Various Artists',
      imageUrl: null,
      thumbnailUrl: null,
      fallbackImageUrl: null,
      coverSource: null,
      deezer: null,
    },
  ],
}

describe('AirMeta artist albums', () => {
  it("reads an artist's whole discography with each release's kind, listens and cover in one request [spec: music/artist-discography]", async () => {
    const fetch = vi.fn(async () => Response.json(discography))
    const result = await createAirMetaArtistAlbums(origin, fetch).read(mbid.toUpperCase())

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL(`/v1/artists/${mbid.toUpperCase()}/albums`, origin),
      expect.any(Object),
    )
    expect(result.photoUrl).toBe('https://cdn.test/radiohead.jpg')
    expect(result.albums).toMatchObject([
      {
        mediaKey: `musicbrainz:release-group:${kidA}`,
        title: 'Kid A',
        releaseYear: '2000',
        primaryType: 'Album',
        secondaryTypes: [],
        appearance: false,
        listenCount: 15086135,
        coverArt: { frontUrl: 'https://cdn.test/kid-a-xl.jpg', frontThumbnailUrl: 'https://cdn.test/kid-a-xl.jpg' },
        fallbackImageUrl: 'https://coverartarchive.org/release-group/kid-a/front-250',
      },
      { primaryType: 'EP', releaseYear: null, coverArt: { frontThumbnailUrl: null }, fallbackImageUrl: null },
      { primaryType: 'Album', secondaryTypes: ['Live'], listenCount: 120 },
      { primaryType: null, secondaryTypes: ['Compilation'], appearance: true, artist: 'Various Artists' },
    ])
  })

  it('turns a 429 from AirMeta into a busy error', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))
    await expect(createAirMetaArtistAlbums(origin, fetch).read(mbid)).rejects.toBeInstanceOf(MetadataBusyError)
  })

  it.each([
    ['a failed request', () => new Response('down', { status: 500 })],
    ['a malformed body', () => new Response('not json')],
    ['another artist', () => Response.json({ ...discography, artist: { ...discography.artist, mbid: kidA } })],
  ])('rejects %s', async (_, respond) => {
    const fetch = vi.fn(async () => respond())
    await expect(createAirMetaArtistAlbums(origin, fetch).read(mbid)).rejects.toBeInstanceOf(MusicProviderError)
  })
})
