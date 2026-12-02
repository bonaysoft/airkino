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

function depsWith(listed: string[] | null) {
  const asked: unknown[] = []
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: listed && {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => listed,
    },
    musicProvider: { artist: async () => lookup },
    artistProfile: {
      profile: async (sources: unknown, artist: unknown) => {
        asked.push({ sources, artist })
        return { photoUrl: 'https://cdn/radiohead.jpg', biography: null }
      },
    },
  }
  return { deps: deps as never as Deps, asked }
}

describe('artist page', () => {
  it('reads the profile from the sources AirMeta lists and drops the lookup ids from the page [spec: music/artist-profile]', async () => {
    const { deps, asked } = depsWith(['musicbrainz', 'deezer', 'wikipedia'])
    const page = await getMusicArtistPage(deps, lookup.mediaKey)
    expect(page).toMatchObject({ name: 'Radiohead', photoUrl: 'https://cdn/radiohead.jpg', biography: null })
    expect(page).not.toHaveProperty('deezerIds')
    expect(page).not.toHaveProperty('wikidataId')
    expect(asked).toEqual([
      {
        sources: { deezer: 'https://airmeta.test/v1/deezer', wikipedia: 'https://airmeta.test/v1/wikipedia' },
        artist: { name: 'Radiohead', deezerIds: ['399'], wikidataId: 'Q44190' },
      },
    ])
  })

  it('asks for the profile with no sources when there is no AirMeta [spec: music/artist-profile-partial]', async () => {
    const { deps, asked } = depsWith(null)
    await getMusicArtistPage(deps, lookup.mediaKey)
    expect(asked).toMatchObject([{ sources: {} }])
  })
})
