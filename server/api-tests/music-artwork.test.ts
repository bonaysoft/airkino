import { env } from 'cloudflare:test'
import { createMetadataCloud } from '@server/adapters/gateways/metadata-cloud'
import { createDeezerArtwork } from '@server/adapters/providers/deezer-artwork'
import { createMusicArtistProfilesRepo } from '@server/adapters/repos/music-artist-profiles'
import { createMusicArtworkRepo } from '@server/adapters/repos/music-artwork'
import { app } from '@server/app'
import { createDb } from '@server/db/client'
import { findAlbumArtwork, findArtistArtwork, withMusicArtwork } from '@server/usecases/music-artwork'
import type { MetadataRead, MetadataReadResult, MusicProvider } from '@server/usecases/ports'
import type { MusicArtistSearchItem, MusicSongSearchItem } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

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
  it("keeps Deezer's matches in D1 and reads no covers on the second page view [spec: music/official-artwork]", async () => {
    const requests: string[][] = []
    const cloud = createMetadataCloud('https://airmeta.test', async (_url, init) => {
      const { requests: reads } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      const queries = reads.map(({ path }) => new URL(path, 'https://airmeta.test').searchParams.get('q') ?? '')
      requests.push(queries)
      return Response.json({
        responses: queries.map((query) => {
          const number = Number(query.match(/Album (\d+)/)?.[1])
          return deezer(
            number % 2 === 0
              ? [
                  {
                    title: `Album ${number}`,
                    artist: { name: 'Radiohead' },
                    cover_xl: ART.imageUrl,
                    cover_big: ART.thumbnailUrl,
                  },
                ]
              : [],
          )
        }),
      })
    })
    const albums = Array.from({ length: 60 }, (_, index) => ({
      key: `musicbrainz:release-group:artwork-${index}`,
      title: `Album ${index}`,
      artist: 'Radiohead',
    }))
    const artworkDeps = {
      metadataCloud: { ...cloud, providers: async () => ['deezer'] } as never,
      musicArtwork: createDeezerArtwork(cloud),
      musicArtworkRepo: createMusicArtworkRepo(createDb(env)),
    }
    const first = await findAlbumArtwork(artworkDeps, albums)
    expect(first).toEqual(new Map(albums.filter((_, index) => index % 2 === 0).map(({ key }) => [key, ART])))
    expect(requests.map((queries) => queries.length)).toEqual([50, 10, 30])
    expect(requests.slice(0, 2).flat()).toEqual(albums.map(({ title }) => `artist:"Radiohead" album:"${title}"`))
    expect(requests[2]).toEqual(albums.filter((_, index) => index % 2 === 1).map(({ title }) => `Radiohead ${title}`))

    requests.length = 0
    await expect(findAlbumArtwork(artworkDeps, albums)).resolves.toEqual(first)
    expect(requests).toEqual([])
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

describe('kept music artwork and artist profiles in D1 [spec: music/artwork-kept]', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('persists resolved covers, photos and artist profiles in D1 so repeat views make no individual artwork or profile reads', async () => {
    const db = createDb(env)
    const artworkRepo = createMusicArtworkRepo(db)
    const profilesRepo = createMusicArtistProfilesRepo(db)
    const now = Date.now()

    // Chunked D1 save + upsert on partial unique index (> SAVE_CHUNK = 9 rows).
    const many = Array.from({ length: 12 }, (_, index) => ({
      subjectKey: `musicbrainz:release-group:chunk-${index}`,
      status: 'found' as const,
      imageUrl: `https://cdn/chunk-${index}-xl.jpg`,
      thumbnailUrl: `https://cdn/chunk-${index}-500.jpg`,
      checkedAt: now,
      expiresAt: now + 60_000,
    }))
    await artworkRepo.save(many, now)
    await artworkRepo.save([{ ...many[0]!, thumbnailUrl: 'https://cdn/chunk-0-updated.jpg' }], now + 100)
    const loaded = await artworkRepo.find(many.map((row) => row.subjectKey))
    expect(loaded.size).toBe(12)
    expect(loaded.get('musicbrainz:release-group:chunk-0')?.thumbnailUrl).toBe('https://cdn/chunk-0-updated.jpg')

    // Artist profile save + upsert.
    const profileKey = 'musicbrainz:artist:00000000-0000-4000-8000-000000000099'
    await profilesRepo.save(
      {
        artistKey: profileKey,
        status: 'found',
        backgroundUrl: 'https://fanart/bg-1.jpg',
        photoUrl: null,
        biography: { summary: 'Bio v1', url: 'https://en.wikipedia.org/wiki/Test' },
        checkedAt: now,
        expiresAt: now + 60_000,
      },
      now,
    )
    await profilesRepo.save(
      {
        artistKey: profileKey,
        status: 'found',
        backgroundUrl: 'https://fanart/bg-2.jpg',
        photoUrl: 'https://fanart/p-2.jpg',
        biography: { summary: 'Bio v2', url: 'https://en.wikipedia.org/wiki/Test' },
        checkedAt: now + 10,
        expiresAt: now + 60_000,
      },
      now + 10,
    )
    expect(await profilesRepo.get(profileKey)).toMatchObject({
      backgroundUrl: 'https://fanart/bg-2.jpg',
      photoUrl: 'https://fanart/p-2.jpg',
      biography: { summary: 'Bio v2', url: 'https://en.wikipedia.org/wiki/Test' },
    })

    // End-to-end HTTP check against workerd + D1: library albums, library artists, and artist page.
    const token = crypto.randomUUID()
    const iso = new Date().toISOString()
    const storageId = crypto.randomUUID()
    const albumId = crypto.randomUUID()
    const fileId = crypto.randomUUID()
    const artistMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const albumMbid = 'b1392450-e666-3926-a536-22c65f834433'
    const artistKey = `musicbrainz:artist:${artistMbid}`
    const albumKey = `musicbrainz:release-group:${albumMbid}`

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users
          (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
         VALUES (?, 'Member', ?, 'admin', 0, ?, ?, ?, ?, ?)`,
      ).bind('artwork-kept-user', 'artwork@airkino.test', 'https://issuer.test', 'artwork-sub', iso, now, now),
      sessionInsert(env.DB, 'artwork-kept-user', token),
      env.DB.prepare(
        `INSERT INTO storages
          (id, name, kind, endpoint, bucket, region, credentials_encrypted, options_json, is_default, is_enabled, health_status, created_at, updated_at)
         VALUES (?, 'Main', 's3', 'https://s3.test', 'media', 'auto', 'enc', '{}', 1, 1, 'online', ?, ?)`,
      ).bind(storageId, now, now),
      env.DB.prepare(
        `INSERT INTO music_library_albums
          (id, album_key, title, artist, artist_key, release_year, cover_url, genres_json, tracks_json, created_at, updated_at)
         VALUES (?, ?, 'OK Computer', 'Radiohead', ?, '1997', 'https://caa/ok', '[]', '[]', ?, ?)`,
      ).bind(albumId, albumKey, artistKey, now, now),
      env.DB.prepare(
        `INSERT INTO music_library_files
          (id, album_id, disc_number, track_number, title, recording_key, duration_ms, format, storage_id, object_key, file_name, size_bytes, created_at)
         VALUES (?, ?, 1, 1, 'Airbag', NULL, 284000, 'flac', ?, 'Music/Radiohead/OK Computer/01.flac', '01.flac', 1000, ?)`,
      ).bind(fileId, albumId, storageId, now),
    ])
    const cookie = await sessionCookie(token)
    const origin = 'https://airmeta-kept.airkino.test'
    const artworkAndProfileReads: string[] = []

    const read = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(input.toString())
      if (url.pathname === '/v1/batch') {
        const { requests } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
        const responses = await Promise.all(
          requests.map(async ({ path }) => {
            const answer = await read(new URL(path, url.origin))
            return { status: answer.status, body: await answer.json().catch(() => null) }
          }),
        )
        return Response.json({ responses })
      }
      if (url.pathname === '/v1/providers') {
        return Response.json({
          providers: ['musicbrainz', 'coverartarchive', 'deezer', 'fanart', 'wikidata', 'wikipedia'].map((id) => ({
            id,
            basePath: `/v1/${id}`,
          })),
        })
      }
      if (url.pathname === `/v1/musicbrainz/artist/${artistMbid}`) {
        return Response.json({
          id: artistMbid,
          name: 'Radiohead',
          type: 'Group',
          country: 'GB',
          'life-span': { begin: '1991' },
          genres: [],
          relations: [
            { type: 'free streaming', url: { resource: 'https://www.deezer.com/artist/399' } },
            { type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q44190' } },
          ],
        })
      }
      if (url.pathname === `/v1/artists/${artistMbid}/albums`) {
        return Response.json({
          artist: { mbid: artistMbid, name: 'Radiohead', imageUrl: 'https://cdn/rh-1000.jpg', deezerId: '399' },
          items: [
            {
              releaseGroup: albumMbid,
              title: 'OK Computer',
              artist: 'Radiohead',
              primaryType: 'album',
              firstReleaseDate: '1997-05-21',
              imageUrl: 'https://cdn/ok-1000.jpg',
              thumbnailUrl: 'https://cdn/ok-500.jpg',
              fallbackImageUrl: null,
              coverSource: 'deezer',
              deezer: { albumId: '123' },
            },
          ],
        })
      }
      if (url.pathname.startsWith('/v1/deezer/search/album')) {
        artworkAndProfileReads.push(url.pathname)
        return Response.json({
          data: [
            {
              title: 'OK Computer',
              artist: { name: 'Radiohead' },
              cover_xl: 'https://cdn/ok-1000.jpg',
              cover_big: 'https://cdn/ok-500.jpg',
            },
          ],
        })
      }
      if (url.pathname.startsWith('/v1/deezer/search/artist') || url.pathname === '/v1/deezer/artist/399') {
        artworkAndProfileReads.push(url.pathname)
        return Response.json(
          url.pathname === '/v1/deezer/artist/399'
            ? {
                id: 399,
                name: 'Radiohead',
                nb_fan: 3e6,
                picture_xl: 'https://cdn/rh-1000.jpg',
                picture_big: 'https://cdn/rh-500.jpg',
              }
            : {
                data: [
                  {
                    name: 'Radiohead',
                    nb_fan: 3e6,
                    picture_xl: 'https://cdn/rh-1000.jpg',
                    picture_big: 'https://cdn/rh-500.jpg',
                  },
                ],
              },
        )
      }
      if (url.pathname === `/v1/fanart/music/${artistMbid}`) {
        artworkAndProfileReads.push(url.pathname)
        return Response.json({ artistbackground: [{ url: 'https://fanart/rh-wide.jpg', likes: '5' }] })
      }
      if (url.pathname === '/v1/wikidata/wiki/Special:EntityData/Q44190.json') {
        artworkAndProfileReads.push(url.pathname)
        return Response.json({ entities: { Q44190: { sitelinks: { enwiki: { title: 'Radiohead' } } } } })
      }
      if (url.pathname === '/v1/wikipedia/page/summary/Radiohead') {
        artworkAndProfileReads.push(url.pathname)
        return Response.json({
          type: 'standard',
          extract: 'Radiohead are an English rock band.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Radiohead' } },
        })
      }
      return new Response('not found', { status: 404 })
    }
    vi.stubGlobal('fetch', vi.fn(read))

    const api = (path: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      headers.set('cookie', cookie)
      if (init?.body) headers.set('content-type', 'application/json')
      return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
        ...env,
        AIRMETA_ORIGIN: origin,
      })
    }
    await api('/api/media-sources', {
      method: 'POST',
      body: JSON.stringify({ kind: 'musicbrainz', mode: 'managed', credentials: {}, options: {}, enabled: true }),
    })

    // First views resolve and persist covers, photo, fanart and Wikipedia biography.
    const albums1 = (await (await api('/api/music-library/albums')).json()) as { items: { coverUrl: string }[] }
    expect(albums1.items[0]?.coverUrl).toBe('https://cdn/ok-500.jpg')
    const artists1 = (await (await api('/api/music-library/artists')).json()) as { items: { coverUrl: string }[] }
    expect(artists1.items[0]?.coverUrl).toBe('https://cdn/rh-500.jpg')
    const artistPage1 = (await (await api(`/api/catalog/artists/${encodeURIComponent(artistKey)}`)).json()) as {
      photoUrl: string
      backgroundUrl: string
      biography: { summary: string } | null
      albums: { coverArt: { frontThumbnailUrl: string } }[]
    }
    expect(artistPage1.photoUrl).toBe('https://cdn/rh-1000.jpg')
    expect(artistPage1.backgroundUrl).toBe('https://fanart/rh-wide.jpg')
    expect(artistPage1.biography?.summary).toBe('Radiohead are an English rock band.')
    expect(artistPage1.albums[0]?.coverArt.frontThumbnailUrl).toBe('https://cdn/ok-500.jpg')
    expect(artworkAndProfileReads.length).toBeGreaterThan(0)

    // Repeat views use kept library artwork and the artist profile alongside the composed discography.
    artworkAndProfileReads.length = 0
    const albums2 = (await (await api('/api/music-library/albums')).json()) as { items: { coverUrl: string }[] }
    const artists2 = (await (await api('/api/music-library/artists')).json()) as { items: { coverUrl: string }[] }
    const artistPage2 = (await (await api(`/api/catalog/artists/${encodeURIComponent(artistKey)}`)).json()) as {
      photoUrl: string
      backgroundUrl: string
      biography: { summary: string } | null
      albums: { coverArt: { frontThumbnailUrl: string } }[]
    }
    expect(albums2.items[0]?.coverUrl).toBe('https://cdn/ok-500.jpg')
    expect(artists2.items[0]?.coverUrl).toBe('https://cdn/rh-500.jpg')
    expect(artistPage2.photoUrl).toBe('https://cdn/rh-1000.jpg')
    expect(artistPage2.backgroundUrl).toBe('https://fanart/rh-wide.jpg')
    expect(artistPage2.biography?.summary).toBe('Radiohead are an English rock band.')
    expect(artistPage2.albums[0]?.coverArt.frontThumbnailUrl).toBe('https://cdn/ok-500.jpg')
    expect(artworkAndProfileReads).toEqual([])
  })
})
