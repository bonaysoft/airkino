import type { MetadataCloud, MetadataReadResult, MusicChartProvider, MusicChartQuery } from '@server/usecases/ports'
import { MusicProviderError } from '@server/usecases/ports'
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
  artist?: { name?: string }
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

function toPage(result: MetadataReadResult | undefined, page: number, pageSize: number): ResourcePage<MusicChartItem> {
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
  const results = (body.data as DeezerEntry[])
    .map(toMusicChartItem)
    .filter((item): item is MusicChartItem => item !== null)
  const totalResults = typeof body.total === 'number' ? body.total : (page - 1) * pageSize + results.length
  return { results, page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults }
}

/** Deezer's charts and editorial new releases, read through AirMeta's batch endpoint. */
export function createDeezerCharts(cloud: Pick<MetadataCloud, 'batch'>): MusicChartProvider {
  async function read(path: string, page: number, pageSize: number) {
    const query = new URLSearchParams({ limit: String(pageSize), index: String((page - 1) * pageSize) })
    const [result] = await cloud.batch([{ provider: 'deezer', path: `${path}?${query}` }])
    return toPage(result, page, pageSize)
  }
  return {
    chart: ({ kind, genreId, page, pageSize }: MusicChartQuery) => read(`chart/${genreId}/${kind}`, page, pageSize),
    newReleases: ({ page, pageSize }) => read('editorial/0/releases', page, pageSize),
  }
}
