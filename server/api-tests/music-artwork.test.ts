import { env } from 'cloudflare:test'
import { createMetadataCloud } from '@server/adapters/gateways/metadata-cloud'
import { createDeezerArtwork } from '@server/adapters/providers/deezer-artwork'
import { findAlbumArtwork, findArtistArtwork, withMusicArtwork } from '@server/usecases/music-artwork'
import type { MetadataRead, MetadataReadResult, MusicProvider } from '@server/usecases/ports'
import type { MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'

const ART = { imageUrl: 'https://cdn/ok-1000.jpg', thumbnailUrl: 'https://cdn/ok-500.jpg' }

function airMeta(answer: (read: MetadataRead) => MetadataReadResult, providers = ['deezer']) {
  const batch = vi.fn(async (reads: MetadataRead[]) => reads.map(answer))
  const metadataCloud = {
    baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
    providers: async () => providers,
    batch,
  }
  return { batch, deps: { metadataCloud: metadataCloud as never, musicArtwork: createDeezerArtwork(metadataCloud) } }
}
const deezer = (data: unknown[]): MetadataReadResult => ({ status: 200, body: { data } }) as MetadataReadResult

describe('official music artwork', () => {
  it("asks AirMeta for Deezer's covers in one batch on every page and keeps no copy in D1 [spec: music/official-artwork]", async () => {
    const { deps, batch } = airMeta((read) =>
      read.path.includes('Album+0%22')
        ? deezer([
            { title: 'Album 0', artist: { name: 'Radiohead' }, cover_xl: ART.imageUrl, cover_big: ART.thumbnailUrl },
          ])
        : deezer([{ title: 'Something else', artist: { name: 'Radiohead' }, cover_xl: 'https://cdn/x.jpg' }]),
    )
    const albums = Array.from({ length: 30 }, (_, index) => ({
      key: `musicbrainz:release-group:artwork-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const first = await findAlbumArtwork(deps, albums)
    expect(first).toEqual(new Map([[albums[0]?.key, ART]]))
    // The advanced search, then a plain one for the 29 it did not match.
    expect(batch.mock.calls.map(([reads]) => reads.length)).toEqual([30, 29])

    await expect(findAlbumArtwork(deps, albums)).resolves.toEqual(first)
    expect(batch).toHaveBeenCalledTimes(4)

    const table = await env.DB.prepare("SELECT name FROM sqlite_master WHERE name = 'music_artwork'").first()
    expect(table).toBeNull()
  })

  it("gives every album of a 60-album library Deezer's cover when Deezer has it [spec: music/official-artwork]", async () => {
    const { deps, batch } = airMeta((read) => {
      const title = decodeURIComponent(read.path.replaceAll('+', ' ')).match(/album:"(Album \d+)"/)?.[1]
      return deezer(
        title ? [{ title, artist: { name: 'Radiohead' }, cover_xl: `${title}-xl`, cover_big: `${title}-big` }] : [],
      )
    })
    const albums = Array.from({ length: 60 }, (_, index) => ({
      key: `musicbrainz:release-group:library-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const found = await findAlbumArtwork(deps, albums)
    expect(found.size).toBe(60)
    expect(found.get(albums[59]?.key as string)).toEqual({ imageUrl: 'Album 59-xl', thumbnailUrl: 'Album 59-big' })
    expect(batch).toHaveBeenCalledTimes(1)
  })

  it("leaves an album AirMeta refuses on its Cover Art Archive cover and the others on Deezer's [spec: music/official-artwork]", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      return Response.json({
        responses: body.requests.map(({ path }) => {
          const title = decodeURIComponent(path.replaceAll('+', ' ')).match(/album:"(Album \d+)"/)?.[1]
          if (title === 'Album 1') return { status: 429, body: null }
          return { status: 200, body: { data: [{ title, artist: { name: 'Radiohead' }, cover_xl: `${title}-xl` }] } }
        }),
      })
    })
    const cloud = createMetadataCloud('https://airmeta.test', fetch)
    const deps = {
      metadataCloud: { ...cloud, providers: async () => ['deezer'] } as never,
      musicArtwork: createDeezerArtwork(cloud),
    }
    const albums = [0, 1, 2].map((index) => ({
      key: `musicbrainz:release-group:refused-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const found = await findAlbumArtwork(deps, albums)
    expect([...found.keys()]).toEqual([albums[0]?.key, albums[2]?.key])
  })

  it("finds an artist's Deezer photo under their MusicBrainz key", async () => {
    const { deps } = airMeta(() =>
      deezer([{ name: 'Radiohead', nb_fan: 10, picture_xl: ART.imageUrl, picture_big: ART.thumbnailUrl }]),
    )
    const key = 'musicbrainz:artist:artwork-radiohead'
    await expect(findArtistArtwork(deps, [{ key, name: 'Radiohead' }])).resolves.toEqual(new Map([[key, ART]]))
  })

  it('asks Deezer nothing while AirMeta does not serve it', async () => {
    const { deps, batch } = airMeta(() => deezer([]), [])
    const album = { key: 'musicbrainz:release-group:artwork-unserved', title: 'Kid A', artist: 'Radiohead' }
    await expect(findAlbumArtwork(deps, [album])).resolves.toEqual(new Map())
    expect(batch).not.toHaveBeenCalled()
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
      musicArtwork: createDeezerArtwork(metadataCloud as never),
      metadataCloud: metadataCloud as never,
    })
    return { provider, batch }
  }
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

    // Deezer unreachable: the Cover Art Archive's cover stands.
    const offline = searchWith(() => {
      throw new Error('offline')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const unknown = await offline.provider.searchSongs(targets, 'radiohead')
    expect(unknown.map((item) => item.coverUrl)).toEqual([caa, caa, null])
  })
})
