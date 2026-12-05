import type { MetadataCloud, MetadataReadResult, MusicChartProvider, MusicChartQuery } from '@server/usecases/ports'
import { MusicProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import type { MusicChartItem, MusicReleaseType, ResourcePage } from '@shared/types'

interface DeezerImageSet {
  cover_big?: string
  cover_xl?: string
  picture_big?: string
  picture_xl?: string
}

interface DeezerEntry extends DeezerImageSet {
  id?: number
  type?: string
  title?: string
  name?: string
  record_type?: string
  release_date?: string
  explicit_lyrics?: boolean
  artist?: DeezerImageSet & { id?: number; name?: string; type?: string }
  album?: DeezerImageSet & { title?: string }
}

interface DeezerList {
  data?: unknown
  total?: number
  error?: unknown
}

const RELEASE_TYPES: readonly MusicReleaseType[] = ['album', 'ep', 'single']

/** Deezer marks an album or artist without art with an empty image hash: `/images/cover//`. */
function realImage(url: string | undefined): string | null {
  return url && !/\/images\/(cover|artist)\/\//.test(url) ? url : null
}

function artwork(images: DeezerImageSet | undefined): Pick<MusicChartItem, 'imageUrl' | 'thumbnailUrl'> {
  const imageUrl = realImage(images?.cover_xl) ?? realImage(images?.picture_xl)
  const thumbnailUrl = realImage(images?.cover_big) ?? realImage(images?.picture_big) ?? imageUrl
  return { imageUrl: imageUrl ?? thumbnailUrl, thumbnailUrl }
}

/** One Deezer album, track or artist as a chart item, or null when it lacks an id or a name. */
export function toMusicChartItem(entry: DeezerEntry): MusicChartItem | null {
  const kind = entry.type
  const title = kind === 'artist' ? entry.name : entry.title
  if (!entry.id || !title || (kind !== 'album' && kind !== 'track' && kind !== 'artist')) return null
  const releaseType = RELEASE_TYPES.find((type) => type === entry.record_type) ?? null
  return {
    mediaKey: `deezer:${kind}:${entry.id}`,
    provider: 'deezer',
    resourceType: kind,
    pageKey: `deezer:${kind}:${entry.id}`,
    title,
    artist: kind === 'artist' ? null : (entry.artist?.name ?? null),
    albumTitle: kind === 'track' ? (entry.album?.title ?? null) : null,
    releaseType: kind === 'album' ? (releaseType ?? 'album') : null,
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(entry.release_date ?? '') ? (entry.release_date as string) : null,
    explicit: entry.explicit_lyrics === true,
    ...artwork(kind === 'track' ? entry.album : entry),
    standing: null,
  }
}

/** A Deezer list's entries, or a failure when Deezer could not be read. */
function entriesOf(result: MetadataReadResult | undefined): { entries: DeezerEntry[]; total: number | undefined } {
  if (result?.retryAfterSeconds !== undefined) throw new MetadataBusyError(result.retryAfterSeconds)
  const body = result?.body as DeezerList | null | undefined
  // Deezer reports its own errors with a 200.
  if (result?.status !== 200 || !body || body.error || !Array.isArray(body.data)) {
    const status = result?.status === 429 ? 429 : 502
    throw new MusicProviderError(
      `Deezer chart could not be read (${result?.status ?? 'no answer'})`,
      status,
      'DEEZER_FAILED',
    )
  }
  return { entries: body.data as DeezerEntry[], total: typeof body.total === 'number' ? body.total : undefined }
}

function toPage(result: MetadataReadResult | undefined, page: number, pageSize: number): ResourcePage<MusicChartItem> {
  const { entries, total } = entriesOf(result)
  const results = entries.map(toMusicChartItem).filter((item): item is MusicChartItem => item !== null)
  const totalResults = total ?? (page - 1) * pageSize + results.length
  return { results, page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults }
}

/** How many of a genre's top songs its artists are drawn from: all Deezer charts. */
const GENRE_SONG_CHART_SIZE = 100

/**
 * A genre's artists: the main artist of each song on the genre's song chart, once each, ranked by
 * their best position, with the photo the song carries. Deezer's own artist chart is the same
 * global list for every genre.
 */
export function songChartArtists(tracks: DeezerEntry[]): MusicChartItem[] {
  const seen = new Set<number>()
  const artists: MusicChartItem[] = []
  for (const track of tracks) {
    const artist = track.artist
    if (!artist?.id || seen.has(artist.id)) continue
    const item = toMusicChartItem({ ...artist, type: 'artist' })
    if (!item) continue
    seen.add(artist.id)
    artists.push(item)
  }
  return artists
}

/**
 * Deezer's charts and editorial new releases, read through AirMeta's batch endpoint. The top
 * artists are Deezer's global artist chart; a genre's are drawn from its song chart.
 */
export function createDeezerCharts(cloud: Pick<MetadataCloud, 'batch'>): MusicChartProvider {
  async function read(path: string, page: number, pageSize: number) {
    const query = new URLSearchParams({ limit: String(pageSize), index: String((page - 1) * pageSize) })
    const [result] = await cloud.batch([{ provider: 'deezer', path: `${path}?${query}` }])
    return toPage(result, page, pageSize)
  }
  async function genreArtists(genreId: number, page: number, pageSize: number) {
    const query = new URLSearchParams({ limit: String(GENRE_SONG_CHART_SIZE), index: '0' })
    const [result] = await cloud.batch([{ provider: 'deezer', path: `chart/${genreId}/tracks?${query}` }])
    const artists = songChartArtists(entriesOf(result).entries)
    const results = artists.slice((page - 1) * pageSize, page * pageSize)
    const totalResults = artists.length
    return { results, page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults }
  }
  return {
    chart: ({ kind, genreId, page, pageSize }: MusicChartQuery) =>
      kind === 'artists' && genreId !== 0
        ? genreArtists(genreId, page, pageSize)
        : read(`chart/${genreId}/${kind}`, page, pageSize),
    newReleases: ({ page, pageSize }) => read('editorial/0/releases', page, pageSize),
  }
}
