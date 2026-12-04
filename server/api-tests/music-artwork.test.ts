import { env } from 'cloudflare:test'
import { createDeezerArtwork } from '@server/adapters/providers/deezer-artwork'
import { createMusicArtworkRepo } from '@server/adapters/repos/music-artwork'
import { createDb } from '@server/db/client'
import { findAlbumArtwork, findArtistArtwork, withMusicArtwork } from '@server/usecases/music-artwork'
import type { MetadataRead, MetadataReadResult, MusicProvider } from '@server/usecases/ports'
import type { MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

const ART = { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }
const NOW = 1_800_000_000_000

function depsWith(lookup: (albums: unknown[]) => Promise<unknown[]>) {
  const albumCovers = vi.fn(lookup)
  return {
    albumCovers,
    musicArtworkRepo: createMusicArtworkRepo(createDb(env)),
    musicArtwork: { albumCovers, artistPhotos: vi.fn(async () => [ART]) } as never,
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => ['deezer'],
      batch: async () => [],
    } as never,
  }
}

describe('official music artwork', () => {
  it("keeps Deezer's cover in D1 and serves it on the next page without asking Deezer again [spec: music/official-artwork]", async () => {
    const deps = depsWith(async (albums) => albums.map((_, index) => (index === 0 ? ART : null)))
    const albums = Array.from({ length: 30 }, (_, index) => ({
      key: `musicbrainz:release-group:artwork-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const first = await findAlbumArtwork(deps, albums, NOW)
    expect(first).toEqual(new Map([[albums[0]?.key, ART]]))

    const again = await findAlbumArtwork(deps, albums, NOW + 60_000)
    expect(again).toEqual(first)
    expect(deps.albumCovers).toHaveBeenCalledTimes(1)

    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM music_artwork WHERE image_url IS NULL').first<{
      n: number
    }>()
    expect(rows?.n).toBeGreaterThanOrEqual(29)
  })

  it("keeps an artist's Deezer photo under their MusicBrainz key", async () => {
    const deps = depsWith(async () => [])
    const key = 'musicbrainz:artist:artwork-radiohead'
    await expect(findArtistArtwork(deps, [{ key, name: 'Radiohead' }], NOW)).resolves.toEqual(new Map([[key, ART]]))
    const row = await env.DB.prepare('SELECT image_url FROM music_artwork WHERE key = ?').bind(key).first()
    expect(row).toEqual({ image_url: ART.imageUrl })
  })
  it('asks Deezer nothing while AirMeta does not serve it', async () => {
    const deps = { ...depsWith(async (albums) => albums.map(() => ART)) }
    const unserved = {
      ...deps,
      metadataCloud: { baseUrl: () => undefined, providers: async () => [], batch: async () => [] } as never,
    }
    const album = { key: 'musicbrainz:release-group:artwork-unserved', title: 'Kid A', artist: 'Radiohead' }
    await expect(findAlbumArtwork(unserved, [album], NOW)).resolves.toEqual(new Map())
    expect(deps.albumCovers).not.toHaveBeenCalled()
  })
})

describe('pictures in music search', () => {
  const albumKey = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
  const caa = `https://coverartarchive.org/release-group/${albumKey.split(':')[2]}/front-500`
  const song = (title: string, album: MusicSongSearchItem['album']): MusicSongSearchItem => ({
    mediaKey: `musicbrainz:recording:${title}`,
    title,
    artists: ['Radiohead'],
    durationMs: null,
    disambiguation: null,
    album,
    coverUrl: album ? caa : null,
  })
  const artist = (name: string): MusicArtistSearchItem => ({
    mediaKey: `musicbrainz:artist:${name}`,
    name,
    type: 'Group',
    country: 'GB',
    disambiguation: null,
    photoUrl: null,
  })

  function searchWith(answer: (read: MetadataRead) => MetadataReadResult) {
    const batch = vi.fn(async (reads: MetadataRead[]) => reads.map(answer))
    const metadataCloud = {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => ['deezer'],
      batch,
    }
    const catalogue = {
      searchArtists: async () => [artist('Radiohead Search'), artist('Nobody Search')],
      searchSongs: async () => [
        song('Karma Police', { mediaKey: albumKey, title: 'OK Computer Search', releaseYear: '1997' }),
        song('Airbag', { mediaKey: albumKey, title: 'OK Computer Search', releaseYear: '1997' }),
        song('Unfiled', null),
      ],
    } as unknown as MusicProvider
    const provider = withMusicArtwork(catalogue, {
      musicArtworkRepo: createMusicArtworkRepo(createDb(env)),
      musicArtwork: createDeezerArtwork(metadataCloud as never),
      metadataCloud: metadataCloud as never,
    })
    return { provider, batch }
  }
  const deezer = (data: unknown[]): MetadataReadResult => ({ status: 200, body: { data } }) as MetadataReadResult
  const targets = {} as never

  it('gives each artist their Deezer photo, looked up in one AirMeta batch [spec: music/search-artists-songs]', async () => {
    const { provider, batch } = searchWith((read) =>
      read.path.includes('Radiohead')
        ? deezer([
            { name: 'Radiohead Search', nb_fan: 10, picture_xl: 'https://cdn/small-xl.jpg' },
            {
              name: 'Radiohead Search',
              nb_fan: 900,
              picture_xl: 'https://cdn/rh-xl.jpg',
              picture_big: 'https://cdn/rh-big.jpg',
            },
          ])
        : deezer([]),
    )
    const found = await provider.searchArtists(targets, 'radiohead')
    expect(found.map((item) => item.photoUrl)).toEqual(['https://cdn/rh-big.jpg', null])
    expect(batch).toHaveBeenCalledTimes(1)
    expect(batch.mock.calls[0]?.[0]).toHaveLength(2)
  })

  it("gives each song its album's Deezer cover in one AirMeta batch, else the Cover Art Archive's [spec: music/search-artists-songs]", async () => {
    const { provider, batch } = searchWith(() =>
      deezer([
        {
          title: 'OK Computer Search',
          artist: { name: 'Radiohead' },
          cover_xl: 'https://cdn/ok-xl.jpg',
          cover_big: 'https://cdn/ok-big.jpg',
        },
      ]),
    )
    const found = await provider.searchSongs(targets, 'radiohead')
    expect(found.map((item) => item.coverUrl)).toEqual(['https://cdn/ok-big.jpg', 'https://cdn/ok-big.jpg', null])
    expect(batch).toHaveBeenCalledTimes(1)
    // Two songs on one album are one lookup; a song without an album asks for nothing.
    expect(batch.mock.calls[0]?.[0]).toHaveLength(1)

    // Nothing kept and Deezer unreachable: the Cover Art Archive's cover stands.
    await env.DB.prepare('DELETE FROM music_artwork WHERE key = ?').bind(albumKey).run()
    const offline = searchWith(() => {
      throw new Error('offline')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const unknown = await offline.provider.searchSongs(targets, 'radiohead')
    expect(unknown.map((item) => item.coverUrl)).toEqual([caa, caa, null])
  })
})
