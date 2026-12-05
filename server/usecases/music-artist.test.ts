import { describe, expect, it } from 'vitest'
import type { Deps } from './deps'
import { getMusicArtistPage } from './music-artist'

const lookup = {
  mediaKey: 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711',
  mbid: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
  name: 'Radiohead',
  type: 'Group',
  country: 'GB',
  disambiguation: null,
  beginYear: '1991',
  endYear: null,
  genres: [],
  albums: [],
  links: {},
  deezerIds: ['399'],
  wikidataId: 'Q44190',
}

function depsWith(
  listed: string[] | null,
  options: {
    fanart?: { backgroundUrl: string | null; photoUrl: string | null }
    deezer?: { imageUrl: string; thumbnailUrl: string } | null
  } = {},
) {
  const asked: unknown[] = []
  const photosAsked: unknown[] = []
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataSettingsRepo: { listAddons: async () => [], getPreferences: async () => null },
    metadataCloud: listed && {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => listed,
      batch: async () => [],
    },
    musicProvider: { artist: async () => lookup },
    musicArtwork: {
      artistPhotos: async (artists: unknown[]) => {
        photosAsked.push(...artists)
        return [
          options.deezer === undefined
            ? { imageUrl: 'https://cdn/radiohead.jpg', thumbnailUrl: 'https://cdn/radiohead-500.jpg' }
            : options.deezer,
        ]
      },
    },
    metadataAddons: {
      fanartArtist: async () => options.fanart ?? { backgroundUrl: null, photoUrl: null },
    },
    artistProfile: {
      profile: async (sources: unknown, artist: unknown) => {
        asked.push({ sources, artist })
        return { biography: null }
      },
    },
  }
  return { deps: deps as never as Deps, asked, photosAsked }
}

describe('artist page', () => {
  it('shows the Deezer photo, the fanart.tv background and the biography from the sources AirMeta lists [spec: music/artist-profile]', async () => {
    const { deps, asked, photosAsked } = depsWith(['musicbrainz', 'deezer', 'fanart', 'wikidata', 'wikipedia'], {
      fanart: { backgroundUrl: 'https://fanart/radiohead-wide.jpg', photoUrl: null },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({
      name: 'Radiohead',
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
      biography: null,
    })
    expect(page).not.toHaveProperty('deezerIds')
    expect(page).not.toHaveProperty('wikidataId')
    expect(photosAsked).toEqual([{ key: lookup.mediaKey, name: 'Radiohead', deezerIds: ['399'] }])
    expect(asked).toEqual([
      {
        sources: { wikidata: 'https://airmeta.test/v1/wikidata', wikipedia: 'https://airmeta.test/v1/wikipedia' },
        artist: { wikidataId: 'Q44190' },
      },
    ])
  })

  it("shows Deezer's photo of the artist even when fanart.tv has one, as the Discover card does [spec: music/artist-photo-deezer-first]", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'], {
      fanart: { backgroundUrl: 'https://fanart/radiohead-wide.jpg', photoUrl: 'https://fanart/radiohead-thumb.jpg' },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: 'https://fanart/radiohead-wide.jpg',
    })
  })

  it("shows fanart.tv's photo only when Deezer has none of the artist [spec: music/artist-photo-deezer-first]", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'], {
      deezer: null,
      fanart: { backgroundUrl: null, photoUrl: 'https://fanart/radiohead-thumb.jpg' },
    })
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({ photoUrl: 'https://fanart/radiohead-thumb.jpg', backgroundUrl: null })
  })

  it("falls back to Deezer's photo when fanart.tv settings or fanart.tv itself cannot be read", async () => {
    const { deps } = depsWith(['musicbrainz', 'deezer', 'fanart'])
    const failingFanart = {
      ...(deps as never as Record<string, unknown>),
      metadataAddons: { fanartArtist: async () => Promise.reject(new Error('fanart down')) },
    } as never as Deps
    await expect(getMusicArtistPage(failingFanart, lookup.mediaKey)).resolves.toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: null,
    })
    const failingSettings = {
      ...(deps as never as Record<string, unknown>),
      metadataSettingsRepo: {
        listAddons: async () => Promise.reject(new Error('d1 down')),
        getPreferences: async () => null,
      },
    } as never as Deps
    await expect(getMusicArtistPage(failingSettings, lookup.mediaKey)).resolves.toMatchObject({
      photoUrl: 'https://cdn/radiohead.jpg',
      backgroundUrl: null,
    })
  })

  it('opens with what is known when there is no AirMeta [spec: music/artist-profile-partial]', async () => {
    const { deps, asked } = depsWith(null)
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({ photoUrl: null, backgroundUrl: null, biography: null })
    expect(asked).toMatchObject([{ sources: {} }])
  })
})
