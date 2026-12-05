import { type MusicChartProvider, type MusicCountryChartProvider, MusicProviderError } from '@server/usecases/ports'
import type { MusicChartItem, ResourcePage } from '@shared/types'
import { AIRMETA_ORIGIN, throwIfMetadataBusy } from './metadata-cloud'

type Source = 'deezer' | 'applemusic'
type Chart = 'tracks' | 'albums' | 'artists' | 'new-releases'
type Paging = { page: number; pageSize: number }
interface ChartEntry {
  source: Source
  type: MusicChartItem['resourceType']
  id: string
  title: string | null
  artist: string | null
  imageUrl: string | null
  musicbrainz: { recording: string | null; releaseGroup: string | null; artist: string | null } | null
}

/** Apple's artwork URL at another size: its URLs end in `<w>x<h>bb.<ext>`. */
export function artworkAt(url: string | null | undefined, size: number): string | null {
  return url?.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${size}x${size}bb.$1`) ?? null
}

const mbType = { track: 'recording', album: 'release-group', artist: 'artist' } as const
const mbField = { track: 'recording', album: 'releaseGroup', artist: 'artist' } as const

function toItem(entry: ChartEntry): MusicChartItem {
  const { source, type, id, artist, musicbrainz } = entry
  const mediaKey = `${source}:${type}:${id}`
  const mbid = musicbrainz?.[mbField[type]]
  const title = (type === 'artist' ? artist : entry.title) ?? id
  const apple = source === 'applemusic'
  const suffix = apple && type === 'album' ? /\s+-\s+(Single|EP)$/.exec(title) : null
  const imageUrl = /\/images\/(cover|artist)\/\//.test(entry.imageUrl ?? '') ? null : entry.imageUrl
  return {
    mediaKey,
    provider: source,
    resourceType: type,
    pageKey: mbid ? `musicbrainz:${mbType[type]}:${mbid}` : mediaKey,
    title: suffix ? title.slice(0, suffix.index) : title,
    artist: type === 'artist' ? null : artist,
    albumTitle: null,
    releaseType: type === 'album' ? (suffix?.[1] === 'EP' ? 'ep' : suffix ? 'single' : 'album') : null,
    releaseDate: null,
    explicit: false,
    imageUrl: apple ? artworkAt(imageUrl, 1000) : imageUrl,
    thumbnailUrl: apple ? artworkAt(imageUrl, 400) : imageUrl,
    standing: null,
  }
}

export function createAirMetaMusicCharts(
  origin: string = AIRMETA_ORIGIN,
  fetchImpl: typeof fetch = fetch,
): {
  deezer: MusicChartProvider
  appleMusic: MusicCountryChartProvider
} {
  async function read(source: Source, chart: Chart, selector: Record<string, string>, paging: Paging) {
    const query = new URLSearchParams({ ...selector, page: String(paging.page), pageSize: String(paging.pageSize) })
    const url = new URL(`/v1/charts/${source}/${chart}?${query}`, origin)
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    await throwIfMetadataBusy(response, url, origin)
    if (!response.ok) {
      await response.body?.cancel()
      const code = source === 'deezer' ? 'DEEZER_FAILED' : 'APPLE_MUSIC_FAILED'
      throw new MusicProviderError(`Chart could not be read (${response.status})`, 502, code)
    }
    const { items, pagination } = (await response.json()) as {
      items: ChartEntry[]
      pagination: Paging & { total: number; totalPages: number }
    }
    return {
      results: items.map(toItem),
      page: pagination.page,
      totalResults: pagination.total,
      totalPages: Math.max(1, pagination.totalPages),
    } satisfies ResourcePage<MusicChartItem>
  }

  async function chartPage(source: Source, chart: Chart, selector: Record<string, string>, paging: Paging) {
    if (paging.pageSize <= 50) return read(source, chart, selector, paging)

    // Airkino also accepts page sizes 51–60. Read the AirMeta pages that overlap that range.
    const start = (paging.page - 1) * paging.pageSize
    const firstPage = Math.floor(start / 50) + 1
    const first = await read(source, chart, selector, { page: firstPage, pageSize: 50 })
    const end = Math.min(start + paging.pageSize, first.totalResults)
    const entries =
      end > firstPage * 50
        ? first.results.concat((await read(source, chart, selector, { page: firstPage + 1, pageSize: 50 })).results)
        : first.results
    return {
      results: entries.slice(start % 50, (start % 50) + paging.pageSize),
      page: paging.page,
      totalResults: first.totalResults,
      totalPages: Math.max(1, Math.ceil(first.totalResults / paging.pageSize)),
    }
  }

  return {
    deezer: {
      chart: ({ kind, genreId, ...paging }) => chartPage('deezer', kind, { genre: String(genreId) }, paging),
      newReleases: (paging) => chartPage('deezer', 'new-releases', { genre: '0' }, paging),
    },
    appleMusic: {
      chart: ({ country, kind, ...paging }) =>
        chartPage('applemusic', kind === 'songs' ? 'tracks' : 'albums', { country: country.toLowerCase() }, paging),
    },
  }
}
