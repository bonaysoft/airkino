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
  chart?: MetadataReadResult
  apple?: MetadataReadResult | 'throws'
  /** The archive's answer by release group; a 404 for any other. */
  archive?: Record<string, number>
  archiveThrows?: true
  /** Deezer's answer by the search's `q`. */
  deezer?: Record<string, unknown[]>
  deezerThrows?: true
}

/** AirMeta answering the chart page, the archive, the country's Apple chart and Deezer's searches; records each batch. */
function cloudWith({
  chart = ok({ entries: [] }),
  apple,
  archive = {},
  archiveThrows,
  deezer = {},
  deezerThrows,
}: Answers) {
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
        if (first?.provider === 'coverartarchive') {
          if (archiveThrows) throw new Error('AirMeta batch failed: 503')
          return batch.map((read) => ({ status: archive[read.path.split('/')[1] ?? ''] ?? 404, body: null }))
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

const query = { country: 'jp', page: 1, pageSize: 20 }
const covers = { country: 'jp', withDeezer: true, withAppleMusic: true }
const RG = '11111111-1111-1111-1111-111111111111'
const RG_BARE = '22222222-2222-2222-2222-222222222222'
const item = (entry: typeof VAUNDY) => toKworbChartItem(entry) as NonNullable<ReturnType<typeof toKworbChartItem>>

describe('Spotify charts from kworb.net [spec: music/charts-spotify-by-country]', () => {
  it("reads a country's daily chart by Spotify's ids, without covers", async () => {
    const { cloud, reads } = cloudWith({ chart: ok({ period: 'daily', entries: [VAUNDY] }) })
    const page = await createKworbCharts(cloud).chart(query)
    expect(reads).toEqual([[{ provider: 'kworb', path: 'spotify/country/jp_daily.html' }]])
    expect(page).toMatchObject({ page: 1, totalPages: 1, totalResults: 1 })
    expect(page.results[0]).toEqual({
      mediaKey: 'kworb:track:4GvJskA0Jn4NorP2YWxuaf',
      provider: 'kworb',
      resourceType: 'track',
      pageKey: 'spotify:track:4GvJskA0Jn4NorP2YWxuaf',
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

  it('pages the chart', async () => {
    const entries = Array.from({ length: 45 }, (_, index) => song(index + 1, `Song ${index + 1}`, 'Artist'))
    const page = await createKworbCharts(cloudWith({ chart: ok({ entries }) }).cloud).chart({ ...query, page: 3 })
    expect(page).toMatchObject({ page: 3, totalPages: 3, totalResults: 45 })
    expect(page.results.map((entry) => entry.mediaKey)).toEqual(
      Array.from({ length: 5 }, (_, index) => `kworb:track:t${index + 41}`),
    )
  })

  it("gives each song its MusicBrainz album's cover, else the very song's on Apple's chart, else on Deezer", async () => {
    const songs = [
      { item: item(VAUNDY), releaseGroup: RG },
      // The archive has no art for this album: the very song on Apple's chart gives it.
      { item: item(song(2, '結び', 'Ayumu Imazu')), releaseGroup: RG_BARE },
      // Apple's song of the same title is by someone else: Deezer's exact match gives it.
      { item: item(song(3, 'ブルーアンバー', 'back number')), releaseGroup: null },
      // Deezer only has another song: no cover.
      { item: item(song(4, 'Unknown', 'Nobody')), releaseGroup: null },
    ]
    const { cloud, reads } = cloudWith({
      archive: { [RG]: 307, [RG_BARE]: 404 },
      apple: ok({
        feed: {
          results: [
            { name: '結び', artistName: 'Ayumu Imazu', artworkUrl100: APPLE_ART },
            { name: 'ブルーアンバー', artistName: 'Someone Else', artworkUrl100: APPLE_ART },
            {
              name: 'しわあわせ (feat. Guest)',
              artistName: 'Vaundy',
              artworkUrl100: 'https://mzstatic/v/100x100bb.jpg',
            },
          ],
        },
      }),
      deezer: {
        'artist:"back number" track:"ブルーアンバー"': [
          track('ブルーアンバー', 'back number', { title: 'Blue Amber', cover_big: 'https://dz/blue.jpg' }),
        ],
        'artist:"Nobody" track:"Unknown"': [track('Another Song', 'Nobody', { cover_big: 'https://dz/r.jpg' })],
      },
    })
    const found = await createKworbCharts(cloud).covers({ ...covers, songs })
    expect(reads.slice(0, 2)).toEqual([
      [
        { provider: 'coverartarchive', path: `release-group/${RG}` },
        { provider: 'coverartarchive', path: `release-group/${RG_BARE}` },
      ],
      [{ provider: 'applemusic', path: 'jp/music/most-played/100/songs.json' }],
    ])
    expect(found[0]).toMatchObject({
      albumTitle: null,
      imageUrl: `https://coverartarchive.org/release-group/${RG}/front`,
      thumbnailUrl: `https://coverartarchive.org/release-group/${RG}/front-500`,
    })
    expect(found[1]).toMatchObject({
      imageUrl: 'https://mzstatic/x/1000x1000bb.jpg',
      thumbnailUrl: 'https://mzstatic/x/400x400bb.jpg',
    })
    expect(found[2]).toMatchObject({ albumTitle: 'Blue Amber', thumbnailUrl: 'https://dz/blue.jpg' })
    expect(found[3]).toMatchObject({ albumTitle: null, imageUrl: null, thumbnailUrl: null })
    // Only the songs without a cover were searched for, each once and exactly.
    expect(reads[2]?.map((read) => new URLSearchParams(read.path.split('?')[1]).get('q'))).toEqual([
      'artist:"back number" track:"ブルーアンバー"',
      'artist:"Nobody" track:"Unknown"',
    ])
    expect(reads).toHaveLength(3)
  })

  it("takes the only song of that title on Apple's chart when Apple writes the artist in another script", async () => {
    const songs = [
      { item: item(song(1, '遇見', 'Stefanie Sun')), releaseGroup: null },
      // Two songs of this title on Apple's chart: neither stands in for it.
      { item: item(song(2, '愛你', 'Kimberley Chen')), releaseGroup: null },
    ]
    const { cloud } = cloudWith({
      apple: ok({
        feed: {
          results: [
            { name: '遇見', artistName: '孫燕姿', artworkUrl100: APPLE_ART },
            { name: '愛你', artistName: '陳芳語', artworkUrl100: APPLE_ART },
            { name: '愛你', artistName: '王心凌', artworkUrl100: APPLE_ART },
          ],
        },
      }),
    })
    const found = await createKworbCharts(cloud).covers({ ...covers, songs, withDeezer: false })
    expect(found[0]).toMatchObject({ thumbnailUrl: 'https://mzstatic/x/400x400bb.jpg' })
    expect(found[1]).toMatchObject({ imageUrl: null, thumbnailUrl: null })
  })

  it('reads neither Apple nor Deezer while each is off, nor the archive for songs without an album', async () => {
    const songs = [{ item: item(VAUNDY), releaseGroup: null }]
    const off = cloudWith({})
    const found = await createKworbCharts(off.cloud).covers({
      ...covers,
      songs,
      withDeezer: false,
      withAppleMusic: false,
    })
    expect(off.reads).toEqual([])
    expect(found[0]?.thumbnailUrl).toBeNull()

    const deezerOnly = cloudWith({
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('しわあわせ', 'Vaundy', { title: 'replica', cover_xl: 'https://dz/xl.jpg' }),
        ],
      },
    })
    const viaDeezer = await createKworbCharts(deezerOnly.cloud).covers({ ...covers, songs, withAppleMusic: false })
    expect(deezerOnly.reads.map((batch) => batch[0]?.provider)).toEqual(['deezer'])
    expect(viaDeezer[0]).toMatchObject({
      albumTitle: 'replica',
      imageUrl: 'https://dz/xl.jpg',
      thumbnailUrl: 'https://dz/xl.jpg',
    })
  })

  it('stops cover lookups when an AirMeta artwork batch is throttled', async () => {
    const reads: MetadataRead[][] = []
    const charts = createKworbCharts({
      async batch(batch) {
        reads.push(batch)
        return [{ status: 429, body: null, retryAfterSeconds: 35 }]
      },
    })
    await expect(
      charts.covers({ ...covers, withAppleMusic: false, songs: [{ item: item(VAUNDY), releaseGroup: RG }] }),
    ).rejects.toMatchObject({ retryAfterSeconds: 35 })
    expect(reads.map((batch) => batch[0]?.provider)).toEqual(['coverartarchive'])
  })

  it('keeps the songs when the archive, Apple and Deezer cannot be read, or Deezer has no cover', async () => {
    const songs = [{ item: item(VAUNDY), releaseGroup: RG }]
    const failing = cloudWith({ archiveThrows: true, apple: 'throws', deezerThrows: true })
    const found = await createKworbCharts(failing.cloud).covers({ ...covers, songs })
    expect(found[0]).toMatchObject({ albumTitle: null, imageUrl: null })

    const coverless = cloudWith({
      apple: { status: 200, body: null },
      deezer: {
        'artist:"Vaundy" track:"しわあわせ"': [
          track('しわあわせ', 'Vaundy', { title: 'replica', cover_big: 'https://cdn/images/cover//500.jpg' }),
        ],
      },
    })
    const bare = await createKworbCharts(coverless.cloud).covers({ ...covers, songs })
    expect(bare[0]).toMatchObject({ albumTitle: 'replica', imageUrl: null, thumbnailUrl: null })
    const noAlbum = cloudWith({
      deezer: { 'artist:"Vaundy" track:"しわあわせ"': [{ title: 'しわあわせ', artist: { name: 'Vaundy' } }] },
    })
    expect((await createKworbCharts(noAlbum.cloud).covers({ ...covers, songs }))[0]?.thumbnailUrl).toBeNull()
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
