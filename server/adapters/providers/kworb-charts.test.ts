import type { MetadataRead, MetadataReadResult } from '@server/usecases/ports'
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

const query = { country: 'jp', page: 1, pageSize: 20, withDeezer: true, withAppleMusic: true }

describe('Spotify charts from kworb.net [spec: music/charts-spotify-by-country]', () => {
  it("reads a country's daily chart and gives songs covers from Apple and Deezer, and Deezer's album", async () => {
    const entries = [
      VAUNDY,
      song(2, '結び', 'Ayumu Imazu'),
      song(3, 'ブルーアンバー', 'back number'),
      song(4, 'Unknown', 'Nobody'),
    ]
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
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('Other', 'Vaundy', { title: 'No' }),
          track('しわあわせ', 'Vaundy', {
            title: 'replica',
            cover_big: 'https://dz/500.jpg',
            cover_xl: 'https://dz/1000.jpg',
          }),
        ],
        // Deezer names the song in another script: a plain search finds it by its artist.
        'back number ブルーアンバー': [
          track('Blue Amber (Karaoke)', 'back number', { title: 'K', cover_big: 'https://dz/k.jpg' }),
          track('Blue Amber', 'back number', { title: 'Blue Amber', cover_big: 'https://dz/blue.jpg' }),
        ],
      },
    })
    const page = await createKworbCharts(cloud).chart(query)
    expect(reads.slice(0, 2)).toEqual([
      [{ provider: 'kworb', path: 'spotify/country/jp_daily.html' }],
      [{ provider: 'applemusic', path: 'jp/music/most-played/100/songs.json' }],
    ])
    expect(reads[2]?.[0]).toEqual({
      provider: 'deezer',
      path: `search/track?${new URLSearchParams({ q: 'artist:"Vaundy" track:"しわあわせ"', limit: '5' })}`,
    })
    expect(page).toMatchObject({ page: 1, totalPages: 1, totalResults: 4 })
    expect(page.results[0]).toEqual({
      mediaKey: 'kworb:track:4GvJskA0Jn4NorP2YWxuaf',
      provider: 'kworb',
      resourceType: 'track',
      title: 'しわあわせ (feat. Guest)',
      artist: 'Vaundy',
      albumTitle: 'replica',
      releaseType: null,
      releaseDate: null,
      explicit: false,
      imageUrl: 'https://dz/1000.jpg',
      thumbnailUrl: 'https://dz/500.jpg',
      standing: { move: 2, entry: null, days: 284, peak: 1, streams: 331344 },
    })
    expect(page.results[1]).toMatchObject({
      albumTitle: null,
      imageUrl: 'https://mzstatic/x/1000x1000bb.jpg',
      thumbnailUrl: 'https://mzstatic/x/400x400bb.jpg',
    })
    // A song found only by a plain search gives its cover, not its album.
    expect(page.results[2]).toMatchObject({ albumTitle: null, thumbnailUrl: 'https://dz/blue.jpg' })
    expect(page.results[3]).toMatchObject({ albumTitle: null, imageUrl: null, thumbnailUrl: null })
    // Only the songs without a cover were searched for again.
    expect(reads[3]?.map((read) => new URLSearchParams(read.path.split('?')[1]).get('q'))).toEqual([
      'back number ブルーアンバー',
      'Nobody Unknown',
    ])
  })

  it('pages the chart, and reads only Apple while Deezer is off', async () => {
    const entries = Array.from({ length: 45 }, (_, index) => song(index + 1, `Song ${index + 1}`, 'Artist'))
    const { cloud, reads } = cloudWith({
      chart: ok({ entries }),
      apple: ok({ feed: { results: [{ name: 'Song 41', artistName: 'Artist', artworkUrl100: APPLE_ART }] } }),
    })
    const page = await createKworbCharts(cloud).chart({ ...query, page: 3, withDeezer: false })
    expect(reads.map((batch) => batch[0]?.provider)).toEqual(['kworb', 'applemusic'])
    expect(page).toMatchObject({ page: 3, totalPages: 3, totalResults: 45 })
    expect(page.results.map((item) => item.mediaKey)).toEqual(
      Array.from({ length: 5 }, (_, index) => `kworb:track:t${index + 41}`),
    )
    expect(page.results[0]?.thumbnailUrl).toBe('https://mzstatic/x/400x400bb.jpg')
  })

  it('reads no Apple chart while Apple Music is off, and needs no second search when all have covers', async () => {
    const { cloud, reads } = cloudWith({
      chart: ok({ entries: [VAUNDY] }),
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('しわあわせ', 'Vaundy', { title: 'replica', cover_xl: 'https://dz/xl.jpg' }),
        ],
      },
    })
    const page = await createKworbCharts(cloud).chart({ ...query, withAppleMusic: false })
    expect(reads.map((batch) => batch[0]?.provider)).toEqual(['kworb', 'deezer'])
    expect(page.results[0]).toMatchObject({ imageUrl: 'https://dz/xl.jpg', thumbnailUrl: 'https://dz/xl.jpg' })
  })

  it('keeps the chart when Apple and Deezer cannot be read, or Deezer has no cover', async () => {
    const failing = cloudWith({ chart: ok({ entries: [VAUNDY] }), apple: 'throws', deezerThrows: true })
    const page = await createKworbCharts(failing.cloud).chart(query)
    expect(page.results[0]).toMatchObject({ albumTitle: null, imageUrl: null })

    const coverless = cloudWith({
      chart: ok({ entries: [VAUNDY] }),
      apple: { status: 200, body: null },
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('しわあわせ', 'Vaundy', { title: 'replica', cover_big: 'https://cdn/images/cover//500.jpg' }),
        ],
        'Vaundy しわあわせ': [{ title: 'No album', artist: { name: 'Vaundy' } }],
      },
    })
    const found = await createKworbCharts(coverless.cloud).chart(query)
    expect(found.results[0]).toMatchObject({ albumTitle: 'replica', imageUrl: null, thumbnailUrl: null })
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
