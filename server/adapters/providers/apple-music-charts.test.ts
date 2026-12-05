import type { MetadataRead, MetadataReadResult } from '@server/usecases/ports'
import { describe, expect, it } from 'vitest'
import { createAppleMusicCharts, toAppleChartItem } from './apple-music-charts'

const ok = (body: unknown): MetadataReadResult => ({ status: 200, body })
const feed = (results: unknown[]) => ok({ feed: { results } })

function cloudWith(...answers: MetadataReadResult[]) {
  const reads: MetadataRead[] = []
  return {
    reads,
    cloud: {
      async batch(batch: MetadataRead[]) {
        reads.push(...batch)
        return batch.map(() => answers[Math.min(reads.length, answers.length) - 1])
      },
    },
  }
}

const ARTWORK = 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/ab/cover.jpg/100x100bb.jpg'
const ALBUM = {
  id: '1440857781',
  name: 'OK Computer',
  artistName: 'Radiohead',
  releaseDate: '1997-05-21',
  artworkUrl100: ARTWORK,
}

describe('Apple Music charts [spec: music/charts-by-country]', () => {
  it("reads a country's whole chart through AirMeta and pages it", async () => {
    const albums = Array.from({ length: 45 }, (_, index) => ({ ...ALBUM, id: String(index + 1) }))
    const { cloud, reads } = cloudWith(feed(albums))
    const page = await createAppleMusicCharts(cloud).chart({ country: 'cn', kind: 'albums', page: 2, pageSize: 20 })
    expect(reads).toEqual([{ provider: 'applemusic', path: 'cn/music/most-played/100/albums.json' }])
    expect(page).toMatchObject({ page: 2, totalPages: 3, totalResults: 45 })
    expect(page.results.map((item) => item.mediaKey)).toEqual(
      Array.from({ length: 20 }, (_, index) => `applemusic:album:${index + 21}`),
    )
  })

  it("maps an album with Apple's larger artwork", () => {
    expect(toAppleChartItem(ALBUM, 'albums')).toEqual({
      mediaKey: 'applemusic:album:1440857781',
      provider: 'applemusic',
      resourceType: 'album',
      pageKey: 'applemusic:album:1440857781',
      title: 'OK Computer',
      artist: 'Radiohead',
      albumTitle: null,
      releaseType: 'album',
      releaseDate: '1997-05-21',
      explicit: false,
      imageUrl: ARTWORK.replace('100x100bb', '1000x1000bb'),
      thumbnailUrl: ARTWORK.replace('100x100bb', '400x400bb'),
      standing: null,
    })
  })

  it('reads a single or an EP from its name, and a song as a track', () => {
    expect(toAppleChartItem({ ...ALBUM, name: 'Creep - Single' }, 'albums')).toMatchObject({
      title: 'Creep',
      releaseType: 'single',
    })
    expect(toAppleChartItem({ ...ALBUM, name: 'My Iron Lung - EP' }, 'albums')).toMatchObject({
      title: 'My Iron Lung',
      releaseType: 'ep',
    })
    expect(
      toAppleChartItem(
        { ...ALBUM, name: 'Paranoid Android - Single', contentAdvisoryRating: 'Explict', releaseDate: '1997' },
        'songs',
      ),
    ).toMatchObject({
      mediaKey: 'applemusic:track:1440857781',
      resourceType: 'track',
      title: 'Paranoid Android - Single',
      releaseType: null,
      releaseDate: null,
      explicit: true,
    })
  })

  it('leaves out entries without an id or a name, and artwork Apple does not give', () => {
    expect(toAppleChartItem({ name: 'Untitled' }, 'albums')).toBeNull()
    expect(toAppleChartItem({ id: '1' }, 'songs')).toBeNull()
    expect(toAppleChartItem({ id: '1', name: 'Untitled' }, 'songs')).toMatchObject({
      artist: null,
      imageUrl: null,
      thumbnailUrl: null,
    })
  })

  it('reads a chart once, and reports one Apple had not built yet rather than asking AirMeta again', async () => {
    const { cloud, reads } = cloudWith({ status: 502, body: null }, feed([ALBUM]))
    await expect(
      createAppleMusicCharts(cloud).chart({ country: 'jp', kind: 'songs', page: 1, pageSize: 20 }),
    ).rejects.toMatchObject({ status: 502 })
    expect(reads).toHaveLength(1)
  })

  it('reports a chart that cannot be read', async () => {
    const charts = (answer: MetadataReadResult) => createAppleMusicCharts(cloudWith(answer).cloud)
    const query = { country: 'us', kind: 'albums', page: 1, pageSize: 20 } as const
    await expect(charts({ status: 504, body: null }).chart(query)).rejects.toMatchObject({
      status: 502,
      code: 'APPLE_MUSIC_FAILED',
    })
    await expect(charts({ status: 429, body: null }).chart(query)).rejects.toMatchObject({ status: 429 })
    await expect(charts(ok({ feed: {} })).chart(query)).rejects.toMatchObject({ status: 502 })
    const empty = await createAppleMusicCharts({ batch: async () => [] })
      .chart(query)
      .catch((error) => error)
    expect(empty).toMatchObject({ status: 502, message: expect.stringContaining('no answer') })
  })
})
