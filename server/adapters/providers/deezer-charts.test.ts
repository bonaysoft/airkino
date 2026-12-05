import type { MetadataRead, MetadataReadResult } from '@server/usecases/ports'
import { describe, expect, it } from 'vitest'
import { createDeezerCharts, toMusicChartItem } from './deezer-charts'

const ok = (body: unknown): MetadataReadResult => ({ status: 200, body })

function cloudWith(answer: MetadataReadResult) {
  const reads: MetadataRead[] = []
  return {
    reads,
    cloud: {
      async batch(batch: MetadataRead[]) {
        reads.push(...batch)
        return batch.map(() => answer)
      },
    },
  }
}

const ALBUM = {
  id: 302127,
  type: 'album',
  title: 'Discovery',
  record_type: 'album',
  explicit_lyrics: false,
  cover_big: 'https://cdn/disc-500.jpg',
  cover_xl: 'https://cdn/disc-1000.jpg',
  artist: { name: 'Daft Punk' },
}

describe('Deezer charts [spec: music/charts-from-deezer]', () => {
  it('reads a genre chart page through AirMeta and keeps its total', async () => {
    const { cloud, reads } = cloudWith(ok({ data: [ALBUM], total: 93 }))
    const page = await createDeezerCharts(cloud).chart({ kind: 'albums', genreId: 152, page: 2, pageSize: 20 })
    expect(reads).toEqual([{ provider: 'deezer', path: 'chart/152/albums?limit=20&index=20' }])
    expect(page).toMatchObject({ page: 2, totalPages: 5, totalResults: 93 })
    expect(page.results).toEqual([
      {
        mediaKey: 'deezer:album:302127',
        provider: 'deezer',
        resourceType: 'album',
        pageKey: 'deezer:album:302127',
        title: 'Discovery',
        artist: 'Daft Punk',
        albumTitle: null,
        releaseType: 'album',
        releaseDate: null,
        explicit: false,
        imageUrl: 'https://cdn/disc-1000.jpg',
        thumbnailUrl: 'https://cdn/disc-500.jpg',
        standing: null,
      },
    ])
  })

  it('reads the editors’ new releases', async () => {
    const { cloud, reads } = cloudWith(ok({ data: [{ ...ALBUM, record_type: 'ep', release_date: '2026-11-27' }] }))
    const page = await createDeezerCharts(cloud).newReleases({ page: 1, pageSize: 10 })
    expect(reads[0]?.path).toBe('editorial/0/releases?limit=10&index=0')
    expect(page.results[0]).toMatchObject({ releaseType: 'ep', releaseDate: '2026-11-27' })
  })

  it('shows a song by its album cover and an artist by their photo, and leaves out placeholders', () => {
    expect(
      toMusicChartItem({
        id: 1,
        type: 'track',
        title: 'One More Time',
        explicit_lyrics: true,
        artist: { name: 'Daft Punk' },
        album: { title: 'Discovery', cover_big: 'https://cdn/a.jpg', cover_xl: 'https://cdn/b.jpg' },
      }),
    ).toMatchObject({ resourceType: 'track', albumTitle: 'Discovery', explicit: true, imageUrl: 'https://cdn/b.jpg' })
    expect(
      toMusicChartItem({ id: 2, type: 'artist', name: 'Nobody', picture_xl: 'https://x/images/artist//1000.jpg' }),
    ).toMatchObject({ title: 'Nobody', artist: null, imageUrl: null, thumbnailUrl: null })
    expect(toMusicChartItem({ id: 3, type: 'playlist', title: 'Mix' })).toBeNull()
  })

  it('fails when Deezer answers an error, which it sends with a 200', async () => {
    const { cloud } = cloudWith(ok({ error: { code: 800 } }))
    await expect(
      createDeezerCharts(cloud).chart({ kind: 'tracks', genreId: 0, page: 1, pageSize: 20 }),
    ).rejects.toThrow('Deezer chart could not be read')
    const limited = cloudWith({ status: 429, body: null })
    await expect(createDeezerCharts(limited.cloud).newReleases({ page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 429,
    })
  })
})

describe("a genre's artists [spec: music/genre-artists-from-songs]", () => {
  const drake = {
    id: 246791,
    name: 'Drake',
    picture_big: 'https://cdn/drake-500.jpg',
    picture_xl: 'https://cdn/drake-1000.jpg',
  }
  const sza = {
    id: 4495513,
    name: 'SZA',
    picture_big: 'https://cdn/sza-500.jpg',
    picture_xl: 'https://cdn/sza-1000.jpg',
  }
  const nobody = { id: 7, name: 'Nobody', picture_xl: 'https://x/images/artist//1000.jpg' }
  const song = (id: number, artist: typeof drake | typeof nobody) => ({
    id,
    type: 'track',
    title: `Song ${id}`,
    artist: { ...artist, type: 'artist' },
    album: { title: 'Album', cover_big: 'https://cdn/cover-500.jpg', cover_xl: 'https://cdn/cover-1000.jpg' },
  })
  const tracks = [song(1, sza), song(2, drake), song(3, sza), song(4, nobody), song(5, drake)]

  it("ranks the artists of the genre's top 100 songs by their best position, once each, with the photo the song carries", async () => {
    const { cloud, reads } = cloudWith(ok({ data: tracks, total: 100 }))
    const page = await createDeezerCharts(cloud).chart({ kind: 'artists', genreId: 116, page: 1, pageSize: 20 })
    expect(reads).toEqual([{ provider: 'deezer', path: 'chart/116/tracks?limit=100&index=0' }])
    expect(page).toMatchObject({ page: 1, totalPages: 1, totalResults: 3 })
    expect(page.results.map((item) => [item.mediaKey, item.title, item.thumbnailUrl, item.imageUrl])).toEqual([
      ['deezer:artist:4495513', 'SZA', 'https://cdn/sza-500.jpg', 'https://cdn/sza-1000.jpg'],
      ['deezer:artist:246791', 'Drake', 'https://cdn/drake-500.jpg', 'https://cdn/drake-1000.jpg'],
      ['deezer:artist:7', 'Nobody', null, null],
    ])
    expect(page.results[0]).toMatchObject({ resourceType: 'artist', pageKey: 'deezer:artist:4495513', artist: null })
  })

  it('pages through the same list', async () => {
    const { cloud } = cloudWith(ok({ data: tracks, total: 100 }))
    const page = await createDeezerCharts(cloud).chart({ kind: 'artists', genreId: 116, page: 2, pageSize: 2 })
    expect(page).toMatchObject({ page: 2, totalPages: 2, totalResults: 3 })
    expect(page.results.map((item) => item.title)).toEqual(['Nobody'])
  })

  it("keeps Deezer's own artist chart for the top artists of every genre", async () => {
    const { cloud, reads } = cloudWith(ok({ data: [{ ...drake, type: 'artist' }], total: 100 }))
    const page = await createDeezerCharts(cloud).chart({ kind: 'artists', genreId: 0, page: 1, pageSize: 20 })
    expect(reads).toEqual([{ provider: 'deezer', path: 'chart/0/artists?limit=20&index=0' }])
    expect(page.results[0]).toMatchObject({ title: 'Drake', thumbnailUrl: 'https://cdn/drake-500.jpg' })
  })

  it('fails like any chart when the song chart cannot be read', async () => {
    const { cloud } = cloudWith(ok({ error: { code: 4 } }))
    await expect(
      createDeezerCharts(cloud).chart({ kind: 'artists', genreId: 116, page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ code: 'DEEZER_FAILED' })
  })
})
