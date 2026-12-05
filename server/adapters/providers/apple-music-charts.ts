import type {
  MetadataCloud,
  MetadataReadResult,
  MusicCountryChartProvider,
  MusicCountryChartQuery,
} from '@server/usecases/ports'
import { MusicProviderError } from '@server/usecases/ports'
import { MetadataBusyError } from '@server/usecases/resource-errors'
import type { MusicChartItem, MusicReleaseType, ResourcePage } from '@shared/types'

interface AppleEntry {
  id?: string
  name?: string
  artistName?: string
  releaseDate?: string
  contentAdvisoryRating?: string
  artworkUrl100?: string
}

interface AppleFeed {
  feed?: { results?: unknown }
}

/** Apple's charts list at most 100 entries; Airkino reads the whole list and pages it itself. */
const CHART_LENGTH = 100

/** Apple names an album that is a single or an EP "Title - Single" or "Title - EP". */
const RELEASE_SUFFIX = /\s+-\s+(Single|EP)$/

/** Apple's artwork URL at another size: its URLs end in `<w>x<h>bb.<ext>`. */
export function artworkAt(url: string | undefined, size: number): string | null {
  if (!url) return null
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${size}x${size}bb.$1`)
}

/** One Apple album or song as a chart item, or null when it lacks an id or a name. */
export function toAppleChartItem(entry: AppleEntry, kind: MusicCountryChartQuery['kind']): MusicChartItem | null {
  if (!entry.id || !entry.name) return null
  const suffix = kind === 'albums' ? RELEASE_SUFFIX.exec(entry.name) : null
  const releaseType: MusicReleaseType | null =
    kind === 'albums' ? (suffix ? (suffix[1] === 'EP' ? 'ep' : 'single') : 'album') : null
  const resourceType = kind === 'albums' ? 'album' : 'track'
  return {
    mediaKey: `applemusic:${resourceType}:${entry.id}`,
    provider: 'applemusic',
    resourceType,
    pageKey: `applemusic:${resourceType}:${entry.id}`,
    title: suffix ? entry.name.slice(0, suffix.index) : entry.name,
    artist: entry.artistName ?? null,
    // Apple's song chart does not name the album.
    albumTitle: null,
    releaseType,
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(entry.releaseDate ?? '') ? (entry.releaseDate as string) : null,
    // Apple's feed spells it "Explict".
    explicit: entry.contentAdvisoryRating === 'Explict' || entry.contentAdvisoryRating === 'Explicit',
    imageUrl: artworkAt(entry.artworkUrl100, 1000),
    thumbnailUrl: artworkAt(entry.artworkUrl100, 400),
    standing: null,
  }
}

function toItems(result: MetadataReadResult | undefined, kind: MusicCountryChartQuery['kind']): MusicChartItem[] {
  if (result?.retryAfterSeconds !== undefined) throw new MetadataBusyError(result.retryAfterSeconds)
  const results = (result?.body as AppleFeed | null | undefined)?.feed?.results
  if (result?.status !== 200 || !Array.isArray(results)) {
    throw new MusicProviderError(
      `Apple Music chart could not be read (${result?.status ?? 'no answer'})`,
      result?.status === 429 ? 429 : 502,
      'APPLE_MUSIC_FAILED',
    )
  }
  return (results as AppleEntry[])
    .map((entry) => toAppleChartItem(entry, kind))
    .filter((item): item is MusicChartItem => item !== null)
}

/** Apple Music's most played albums and songs in a country, read through AirMeta's batch endpoint. */
export function createAppleMusicCharts(cloud: Pick<MetadataCloud, 'batch'>): MusicCountryChartProvider {
  return {
    async chart({ country, kind, page, pageSize }) {
      const path = `${country}/music/most-played/${CHART_LENGTH}/${kind}.json`
      const [result] = await cloud.batch([{ provider: 'applemusic', path }])
      const items = toItems(result, kind)
      const results = items.slice((page - 1) * pageSize, page * pageSize)
      return {
        results,
        page,
        totalPages: Math.max(1, Math.ceil(items.length / pageSize)),
        totalResults: items.length,
      } satisfies ResourcePage<MusicChartItem>
    },
  }
}
