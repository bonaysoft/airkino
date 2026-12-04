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
