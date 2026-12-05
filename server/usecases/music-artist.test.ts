import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { getMusicArtistPage } from './music-artist'

const requested = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const canonical = 'a74b1b7f-71a5-4011-9441-d0b5e4122712'

function fixture(providers: string[], managed = true) {
  const artist = vi.fn(async () => ({
    mbid: canonical,
    name: 'Radiohead',
    photoUrl: 'https://example.org/photo.jpg',
    imageSource: 'deezer',
    backgroundUrl: 'https://example.org/background.jpg',
    biography: { summary: 'Biography', url: 'https://example.org/bio' },
  }))
  const similar = vi.fn(async () => [{ mbid: null, deezerId: '1', name: 'Other' }])
  const discography = vi.fn(async () => ({ albums: [], photoUrl: null }))
  const legacy = vi.fn(async () => ({ name: 'Radiohead' }))
  const deps = {
    mediaSourcesRepo: {
      findEnabled: async () =>
        managed ? { options: { mode: 'managed' }, credentials: {} } : { options: { mode: 'custom' }, credentials: {} },
    },
    metadataCloud: { providers: async () => providers, baseUrl: (id: string) => `https://airmeta.test/v1/${id}` },
    metadataSettingsRepo: {
      getMemberLanguage: async () => 'zh-CN',
      getPreferences: async () => null,
      listAddons: async () => [],
    },
    artistAlbums: { read: discography },
    musicDetail: { artist, similar },
    musicProvider: { artist: legacy },
  } as unknown as Deps
  return { deps, artist, similar, discography, legacy }
}

describe('composed artist page', () => {
  it('uses the requested ID for the header and the canonical ID for both shelves [spec: music/artist-photo-deezer-first]', async () => {
    const { deps, artist, similar, discography } = fixture([
      'musicbrainz',
      'coverartarchive',
      'deezer',
      'fanart',
      'wikidata',
      'wikipedia',
    ])
    const page = await getMusicArtistPage(deps, `musicbrainz:artist:${requested}`, 'member')
    expect(artist).toHaveBeenCalledOnce()
    expect(artist).toHaveBeenCalledWith(requested, 'zh-CN')
    expect(similar).toHaveBeenCalledWith(canonical)
    expect(discography).toHaveBeenCalledWith(canonical, true)
    expect(page).toMatchObject({
      mbid: canonical,
      photoUrl: expect.any(String),
      backgroundUrl: expect.any(String),
      biography: expect.any(Object),
      similarArtists: [{ mbid: null }],
    })
  })

  it('omits artwork and biography from unavailable sources', async () => {
    const { deps, similar } = fixture(['musicbrainz', 'coverartarchive'])
    await expect(getMusicArtistPage(deps, `musicbrainz:artist:${requested}`)).resolves.toMatchObject({
      photoUrl: null,
      backgroundUrl: null,
      biography: null,
      similarArtists: [],
    })
    expect(similar).not.toHaveBeenCalled()
  })

  it('respects custom MusicBrainz configuration and rejects malformed IDs', async () => {
    const { deps, artist, legacy } = fixture([], false)
    await getMusicArtistPage(deps, `musicbrainz:artist:${requested}`)
    expect(legacy).toHaveBeenCalledOnce()
    expect(artist).not.toHaveBeenCalled()
    await expect(getMusicArtistPage(deps, 'invalid')).rejects.toMatchObject({ status: 400 })
  })
})
