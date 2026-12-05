import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { getMusicArtistPage } from './music-artist'
import { MusicProviderError } from './ports'
import { MetadataBusyError } from './resource-errors'

const requested = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
const canonical = 'a74b1b7f-71a5-4011-9441-d0b5e4122712'

function fixture(providers: string[], proxy = true) {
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
        proxy
          ? { options: { connection: 'proxy' }, credentials: {} }
          : { options: { connection: 'direct' }, credentials: {} },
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
    const { deps, artist, similar, discography } = fixture(['musicbrainz', 'fanart'])
    const page = await getMusicArtistPage(deps, `musicbrainz:artist:${requested}`, 'member')
    expect(artist).toHaveBeenCalledOnce()
    expect(artist).toHaveBeenCalledWith(requested, 'zh-CN')
    expect(similar).toHaveBeenCalledWith(canonical)
    expect(discography).toHaveBeenCalledWith(canonical)
    expect(page).toMatchObject({
      mbid: canonical,
      photoUrl: expect.any(String),
      backgroundUrl: expect.any(String),
      biography: expect.any(Object),
      similarArtists: [{ mbid: null }],
    })
  })

  it('keeps composed artwork and biography when fanart.tv is unavailable', async () => {
    const { deps, similar } = fixture(['musicbrainz'])
    await expect(getMusicArtistPage(deps, `musicbrainz:artist:${requested}`)).resolves.toMatchObject({
      photoUrl: expect.any(String),
      backgroundUrl: null,
      biography: expect.any(Object),
      similarArtists: [{ mbid: null }],
    })
    expect(similar).toHaveBeenCalledWith(canonical)
  })

  it('keeps the artist page when similar artists fail and propagates AirMeta cooldowns', async () => {
    const { deps, similar, discography } = fixture(['musicbrainz'])
    const key = `musicbrainz:artist:${requested}`
    similar.mockRejectedValueOnce(new MusicProviderError('Similar artists unavailable', 502, 'MUSIC_DETAIL_FAILED'))
    await expect(getMusicArtistPage(deps, key)).resolves.toMatchObject({
      name: 'Radiohead',
      biography: expect.any(Object),
      similarArtists: [],
    })
    expect(discography).toHaveBeenCalledWith(canonical)

    const busy = new MetadataBusyError(30)
    similar.mockRejectedValueOnce(busy)
    await expect(getMusicArtistPage(deps, key)).rejects.toBe(busy)
  })

  it('composes artist pages with a direct MusicBrainz connection and rejects malformed IDs', async () => {
    const { deps, artist, legacy } = fixture([], false)
    await getMusicArtistPage(deps, `musicbrainz:artist:${requested}`)
    expect(legacy).not.toHaveBeenCalled()
    expect(artist).toHaveBeenCalledOnce()
    await expect(getMusicArtistPage(deps, 'invalid')).rejects.toMatchObject({ status: 400 })
  })
})
