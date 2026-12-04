import type { MetadataRead, MetadataReadResult } from '@server/usecases/ports'
import type { MusicChartItem } from '@shared/types'
import { describe, expect, it } from 'vitest'
import { createKworbCharts, toKworbChartItem } from './kworb-charts'

const ok = (body: unknown): MetadataReadResult => ({ status: 200, body })

const VAUNDY = {
  rank: 1,
  move: 2,
  entry: null,
  trackId: '4GvJskA0Jn4NorP2YWxuaf',
  title: 'しわあわせ (feat. Guest)',
  artists: [{ id: 'a1', name: 'Vaundy' }],
  periods: 284,
  peak: 1,
  streams: 331344,
}

const song = (rank: number, title: string, artist: string) => ({
  ...VAUNDY,
  rank,
  trackId: `t${rank}`,
  title,
  artists: [{ id: `a${rank}`, name: artist }],
})

const track = (title: string, artist: string, album: Record<string, string>) => ({
  title,
  artist: { name: artist },
  album,
})

const APPLE_ART = 'https://mzstatic/x/100x100bb.jpg'

interface Answers {
  chart: MetadataReadResult
  apple?: MetadataReadResult | 'throws'
  /** Deezer's answer by the search's `q`. */
  deezer?: Record<string, unknown[]>
  deezerThrows?: true
}

/** AirMeta answering the chart page, the country's Apple chart and Deezer's searches; records each batch. */
function cloudWith({ chart, apple, deezer = {}, deezerThrows }: Answers) {
  const reads: MetadataRead[][] = []
  return {
    reads,
    cloud: {
      async batch(batch: MetadataRead[]) {
        reads.push(batch)
        const first = batch[0]
        if (first?.provider === 'kworb') return [chart]
        if (first?.provider === 'applemusic') {
          if (apple === 'throws') throw new Error('AirMeta batch failed: 504')
          return [apple ?? { status: 502, body: null }]
        }
        if (deezerThrows) throw new Error('AirMeta batch failed: 503')
        return batch.map((read) => {
          const q = new URLSearchParams(read.path.split('?')[1]).get('q') ?? ''
          return ok({ data: deezer[q] ?? [] })
        })
      },
    },
  }
}

const query = { country: 'jp', page: 1, pageSize: 20, withAppleMusic: true }

describe('Spotify charts from kworb.net [spec: music/charts-spotify-by-country]', () => {
  it("reads a country's daily chart and gives songs the cover of the same song on Apple's chart", async () => {
    const entries = [song(1, '結び', 'Ayumu Imazu'), song(2, 'ブルーアンバー', 'back number'), VAUNDY]
    const { cloud, reads } = cloudWith({
      chart: ok({ period: 'daily', entries }),
      apple: ok({
        feed: {
          results: [
            // Apple names Ayumu Imazu in Japanese: the only song of that title still counts.
            { name: '結び', artistName: '今津渉', artworkUrl100: APPLE_ART },
            { name: 'ブルーアンバー', artistName: 'Someone Else', artworkUrl100: APPLE_ART },
            { name: 'ブルーアンバー', artistName: 'Another', artworkUrl100: APPLE_ART },
          ],
        },
      }),
    })
    const page = await createKworbCharts(cloud).chart(query)
    expect(reads).toEqual([
      [{ provider: 'kworb', path: 'spotify/country/jp_daily.html' }],
      [{ provider: 'applemusic', path: 'jp/music/most-played/100/songs.json' }],
    ])
    expect(page).toMatchObject({ page: 1, totalPages: 1, totalResults: 3 })
    expect(page.results[0]).toMatchObject({
      imageUrl: 'https://mzstatic/x/1000x1000bb.jpg',
      thumbnailUrl: 'https://mzstatic/x/400x400bb.jpg',
    })
    // Two songs of that title by other artists: neither is taken.
    expect(page.results[1]).toMatchObject({ imageUrl: null, thumbnailUrl: null })
    expect(page.results[2]).toEqual({
      mediaKey: 'kworb:track:4GvJskA0Jn4NorP2YWxuaf',
      provider: 'kworb',
      resourceType: 'track',
      title: 'しわあわせ (feat. Guest)',
      artist: 'Vaundy',
      albumTitle: null,
      releaseType: null,
      releaseDate: null,
      explicit: false,
      imageUrl: null,
      thumbnailUrl: null,
      standing: { move: 2, entry: null, days: 284, peak: 1, streams: 331344 },
    })
  })

  it('pages the chart, and reads no Apple chart while Apple Music is off', async () => {
    const entries = Array.from({ length: 45 }, (_, index) => song(index + 1, `Song ${index + 1}`, 'Artist'))
    const { cloud, reads } = cloudWith({ chart: ok({ entries }) })
    const page = await createKworbCharts(cloud).chart({ ...query, page: 3, withAppleMusic: false })
    expect(reads.map((batch) => batch[0]?.provider)).toEqual(['kworb'])
    expect(page).toMatchObject({ page: 3, totalPages: 3, totalResults: 45 })
    expect(page.results.map((item) => item.mediaKey)).toEqual(
      Array.from({ length: 5 }, (_, index) => `kworb:track:t${index + 41}`),
    )
  })

  it('keeps the chart when Apple cannot be read', async () => {
    const { cloud } = cloudWith({ chart: ok({ entries: [VAUNDY] }), apple: 'throws' })
    expect((await createKworbCharts(cloud).chart(query)).results[0]).toMatchObject({ imageUrl: null })
  })

  it("finds songs' covers on Deezer by an exact search, then a plain one for names in another script", async () => {
    const songs = [VAUNDY, song(2, 'ブルーアンバー', 'back number'), song(3, 'Unknown', 'Nobody')]
      .map(toKworbChartItem)
      .filter((item) => item !== null)
    const { cloud, reads } = cloudWith({
      chart: ok({ entries: [] }),
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('Other', 'Vaundy', { title: 'No' }),
          track('しわあわせ', 'Vaundy', { cover_big: 'https://dz/500.jpg', cover_xl: 'https://dz/1000.jpg' }),
        ],
        // Deezer names the song in another script: a plain search finds it by its artist.
        'back number ブルーアンバー': [
          track('Blue Amber (Karaoke)', 'back number', { cover_big: 'https://dz/k.jpg' }),
          track('Blue Amber', 'back number', { cover_big: 'https://dz/blue.jpg' }),
        ],
        // An album without art is no cover.
        'Nobody Unknown': [track('Unknown', 'Nobody', { cover_big: 'https://cdn/images/cover//500.jpg' })],
      },
    })
    const covers = await createKworbCharts(cloud).deezerCovers(songs)
    expect(reads[0]?.[0]).toEqual({
      provider: 'deezer',
      path: `search/track?${new URLSearchParams({ q: 'artist:"Vaundy" track:"しわあわせ"', limit: '5' })}`,
    })
    // Only the songs without a cover were searched for again.
    expect(reads[1]?.map((read) => new URLSearchParams(read.path.split('?')[1]).get('q'))).toEqual([
      'back number ブルーアンバー',
      'Nobody Unknown',
    ])
    expect(covers).toEqual([
      { imageUrl: 'https://dz/1000.jpg', thumbnailUrl: 'https://dz/500.jpg' },
      { imageUrl: 'https://dz/blue.jpg', thumbnailUrl: 'https://dz/blue.jpg' },
      null,
    ])
  })

  it('gives no answer for songs it could not search for, so they are asked again', async () => {
    const vaundy = toKworbChartItem(VAUNDY) as MusicChartItem
    const failing = cloudWith({ chart: ok({ entries: [] }), deezerThrows: true })
    expect(await createKworbCharts(failing.cloud).deezerCovers([vaundy])).toEqual([undefined])
    expect(await createKworbCharts(failing.cloud).deezerCovers([])).toEqual([])

    let calls = 0
    const looseFails = {
      async batch(batch: MetadataRead[]) {
        calls += 1
        if (calls > 1) throw new Error('AirMeta batch failed: 503')
        return batch.map(() => ok({ data: [] }))
      },
    }
    expect(await createKworbCharts(looseFails).deezerCovers([vaundy])).toEqual([undefined])
  })

  it('reads new and returning songs, and leaves out rows it cannot use', () => {
    expect(
      toKworbChartItem({ ...VAUNDY, move: null, entry: 'new', periods: undefined, peak: undefined }),
    ).toMatchObject({ standing: { move: null, entry: 'new', days: 1, peak: 1, streams: 331344 } })
    expect(toKworbChartItem({ ...VAUNDY, entry: 'returning', streams: null })?.standing).toMatchObject({
      entry: 'returning',
      streams: null,
    })
    expect(toKworbChartItem({ ...VAUNDY, entry: 'other' as never })?.standing?.entry).toBeNull()
    expect(toKworbChartItem({ ...VAUNDY, trackId: undefined })).toBeNull()
    expect(toKworbChartItem({ ...VAUNDY, artists: [{ id: 'x' } as never] })).toBeNull()
    expect(toKworbChartItem({ ...VAUNDY, rank: undefined })).toBeNull()
  })

  it('reports a chart that cannot be read', async () => {
    const charts = (chart: MetadataReadResult) => createKworbCharts(cloudWith({ chart }).cloud)
    await expect(charts({ status: 502, body: { error: 'x' } }).chart(query)).rejects.toMatchObject({
      status: 502,
      code: 'KWORB_FAILED',
    })
    await expect(charts({ status: 429, body: null }).chart(query)).rejects.toMatchObject({ status: 429 })
    const empty = await createKworbCharts({ batch: async () => [] })
      .chart(query)
      .catch((error) => error)
    expect(empty).toMatchObject({ status: 502, message: expect.stringContaining('no answer') })
  })
})
