import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import type {
  AddonTarget,
  BangumiSubject,
  BangumiTarget,
  FanartTitle,
  MetadataAddonsProvider,
} from '@server/usecases/ports'
import { ResourceUpstreamError } from '@server/usecases/resource-errors'
import type { MediaExternalRating } from '@shared/types'

// Bangumi asks every client to name itself.
const BANGUMI_USER_AGENT = 'airkino/1.0 (https://github.com/bonaysoft/airkino)'

interface OmdbResponse {
  Response?: string
  Error?: string
  Title?: string
  imdbID?: string
  Ratings?: Array<{ Source?: string; Value?: string }>
}

interface FanartImage {
  url?: string
  lang?: string
  likes?: string
}

interface BangumiSubjectResponse {
  id?: number
  name?: string
  name_cn?: string
  rating?: { score?: number }
  images?: { common?: string; medium?: string; large?: string }
}

interface MdblistResponse {
  title?: string
  ratings?: Array<{ source?: string; value?: number | null; score?: number | null; url?: string | null }>
}

const OMDB_SOURCES: Record<string, MediaExternalRating['source']> = {
  'Internet Movie Database': 'imdb',
  'Rotten Tomatoes': 'rottenTomatoes',
  Metacritic: 'metacritic',
}

async function readJson<T>(
  provider: string,
  url: URL | string,
  init: RequestInit = {},
  metadataOrigin?: string,
): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', ...init.headers },
      signal: AbortSignal.timeout(10_000),
    })
  } catch (cause) {
    throw new ResourceUpstreamError(`${provider} request failed.`, { cause })
  }
  await throwIfMetadataBusy(response, url, metadataOrigin)
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new ResourceUpstreamError(`${provider} request failed: ${response.status}${errorDetail(body)}`)
  }
  return (await response.json()) as T
}

/** The provider's own error text, when its body carries one. */
function errorDetail(body: string): string {
  try {
    const payload = JSON.parse(body) as { Error?: unknown; error?: unknown; title?: unknown }
    const message = payload.Error ?? payload.error ?? payload.title
    return typeof message === 'string' && message ? ` (${message})` : ''
  } catch {
    return ''
  }
}

/** The target's URL for a provider path, with the administrator's key as the query parameter the provider reads. */
function addonUrl(target: AddonTarget, path: string, keyParam: string): URL {
  const url = new URL(`${target.baseUrl}/${path}`)
  if (target.apiKey) url.searchParams.set(keyParam, target.apiKey)
  return url
}

export async function readOmdbRatings(target: AddonTarget, imdbId: string, metadataOrigin?: string) {
  const url = addonUrl(target, '', 'apikey')
  url.searchParams.set('i', imdbId)
  const payload = await readJson<OmdbResponse>('OMDb', url, {}, metadataOrigin)
  if (payload.Response === 'False') throw new ResourceUpstreamError(`OMDb: ${payload.Error || 'no answer'}`)
  const ratings = (payload.Ratings ?? []).flatMap((rating): MediaExternalRating[] => {
    const source = rating.Source ? OMDB_SOURCES[rating.Source] : undefined
    if (!source || !rating.Value || rating.Value === 'N/A') return []
    return [{ source, value: rating.Value, url: ratingUrl(source, imdbId) }]
  })
  return { title: payload.Title || null, ratings }
}

function ratingUrl(source: MediaExternalRating['source'], imdbId: string): string | null {
  return source === 'imdb' ? `https://www.imdb.com/title/${imdbId}/` : null
}

// MDBList's sources, by its own names, and how each one shows its score.
const MDBLIST_SOURCES: Record<string, { source: MediaExternalRating['source']; format: (value: number) => string }> = {
  imdb: { source: 'imdb', format: (value) => `${value}/10` },
  tomatoes: { source: 'rottenTomatoes', format: (value) => `${value}%` },
  metacritic: { source: 'metacritic', format: (value) => `${value}/100` },
  letterboxd: { source: 'letterboxd', format: (value) => `${value}/5` },
  trakt: { source: 'trakt', format: (value) => `${value}%` },
}

export async function readMdblistRatings(
  target: AddonTarget,
  kind: 'movie' | 'show',
  imdbId: string,
  metadataOrigin?: string,
) {
  const payload = await readJson<MdblistResponse>(
    'MDBList',
    addonUrl(target, `imdb/${kind}/${imdbId}`, 'apikey'),
    {},
    metadataOrigin,
  )
  const ratings = (payload.ratings ?? []).flatMap((rating): MediaExternalRating[] => {
    const known = rating.source ? MDBLIST_SOURCES[rating.source] : undefined
    if (!known || rating.value === null || rating.value === undefined) return []
    return [
      { source: known.source, value: known.format(rating.value), url: rating.url || ratingUrl(known.source, imdbId) },
    ]
  })
  return { title: payload.title || null, ratings }
}

export async function readFanartLogo(
  target: AddonTarget,
  title: FanartTitle,
  language: string | null,
  metadataOrigin?: string,
) {
  const path = title.kind === 'movie' ? `movies/${title.tmdbId}` : `tv/${encodeURIComponent(title.tvdbId)}`
  const url = addonUrl(target, path, 'api_key')
  let payload: Record<string, FanartImage[] | undefined>
  try {
    payload = await readJson('fanart.tv', url, {}, metadataOrigin)
  } catch (error) {
    // fanart.tv answers 404 for a title it has no art for.
    if (error instanceof ResourceUpstreamError && error.message.includes(': 404')) return null
    throw error
  }
  const keys = title.kind === 'movie' ? ['hdmovielogo', 'movielogo'] : ['hdtvlogo', 'clearlogo']
  return pickFanartLogo(
    keys.flatMap((key) => payload[key] ?? []),
    language,
  )
}

/**
 * What fanart.tv has of a music artist (by MusicBrainz id): the most liked wide background, 4K
 * first, and the most liked square photo. Each is null when fanart.tv has none.
 */
export async function readFanartArtist(target: AddonTarget, artistMbid: string, metadataOrigin?: string) {
  const url = addonUrl(target, `music/${encodeURIComponent(artistMbid)}`, 'api_key')
  let payload: Record<string, FanartImage[] | undefined>
  try {
    payload = await readJson('fanart.tv', url, {}, metadataOrigin)
  } catch (error) {
    if (error instanceof ResourceUpstreamError && error.message.includes(': 404')) {
      return { backgroundUrl: null, photoUrl: null }
    }
    throw error
  }
  const mostLiked = (...keys: string[]) =>
    keys
      .map(
        (key) =>
          [...(payload[key] ?? [])]
            .filter((image): image is FanartImage & { url: string } => Boolean(image.url))
            .sort((a, b) => Number(b.likes ?? 0) - Number(a.likes ?? 0))[0]?.url,
      )
      .find(Boolean) ?? null
  return { backgroundUrl: mostLiked('artist4kbackground', 'artistbackground'), photoUrl: mostLiked('artistthumb') }
}

/** The reader's language first, then English, then art without words; most liked within each. */
export function pickFanartLogo(images: FanartImage[], language: string | null): string | null {
  const rank = (image: FanartImage) => {
    if (language && image.lang === language) return 0
    if (image.lang === 'en') return 1
    if (!image.lang || image.lang === '00') return 2
    return 3
  }
  const best = images
    .filter((image): image is FanartImage & { url: string } => Boolean(image.url))
    .map((image, index) => ({ image, index }))
    .sort(
      (a, b) =>
        rank(a.image) - rank(b.image) || Number(b.image.likes ?? 0) - Number(a.image.likes ?? 0) || a.index - b.index,
    )[0]
  return best?.image.url ?? null
}

function toBangumiSubject(payload: BangumiSubjectResponse): BangumiSubject | null {
  if (!payload.id || !payload.name) return null
  return {
    id: payload.id,
    name: payload.name,
    nameCn: payload.name_cn?.trim() || null,
    score: payload.rating?.score ? payload.rating.score : null,
    imageUrl: payload.images?.common ?? payload.images?.medium ?? payload.images?.large ?? null,
  }
}

/** The first anime Bangumi finds by this name. AirMeta takes the search as a GET, Bangumi as a POST. */
export async function searchBangumi(
  target: BangumiTarget,
  name: string,
  metadataOrigin?: string,
): Promise<BangumiSubject | null> {
  const url = new URL(`${target.baseUrl}/v0/search/subjects`)
  url.searchParams.set('limit', '1')
  // Type 2 is anime.
  let init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': BANGUMI_USER_AGENT },
    body: JSON.stringify({ keyword: name, filter: { type: [2] } }),
  }
  if (target.viaAirMeta) {
    url.searchParams.set('keyword', name)
    url.searchParams.set('type', '2')
    init = {}
  }
  const payload = await readJson<{ data?: BangumiSubjectResponse[] }>('Bangumi', url, init, metadataOrigin)
  const first = payload.data?.[0]
  return first ? toBangumiSubject(first) : null
}

export async function readBangumiSubject(
  target: BangumiTarget,
  id: number,
  metadataOrigin?: string,
): Promise<BangumiSubject> {
  const payload = await readJson<BangumiSubjectResponse>(
    'Bangumi',
    `${target.baseUrl}/v0/subjects/${id}`,
    {
      headers: { 'User-Agent': BANGUMI_USER_AGENT },
    },
    metadataOrigin,
  )
  const subject = toBangumiSubject(payload)
  if (!subject) throw new ResourceUpstreamError('Bangumi returned no subject.')
  return subject
}

export function createMetadataAddonsProvider(metadataOrigin?: string): MetadataAddonsProvider {
  return {
    omdbRatings: (target, id) => readOmdbRatings(target, id, metadataOrigin),
    fanartLogo: (target, title, language) => readFanartLogo(target, title, language, metadataOrigin),
    fanartArtist: (target, id) => readFanartArtist(target, id, metadataOrigin),
    mdblistRatings: (target, kind, id) => readMdblistRatings(target, kind, id, metadataOrigin),
    bangumiSearch: (target, name) => searchBangumi(target, name, metadataOrigin),
    bangumiSubject: (target, id) => readBangumiSubject(target, id, metadataOrigin),
  }
}

export const metadataAddonsProvider = createMetadataAddonsProvider()
