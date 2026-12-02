import type { BangumiSubject, FanartTitle, MetadataAddonsProvider } from '@server/usecases/ports'
import { ResourceUpstreamError } from '@server/usecases/resource-errors'
import type { MediaExternalRating } from '@shared/types'

const OMDB_BASE = 'https://www.omdbapi.com'
const FANART_BASE = 'https://webservice.fanart.tv/v3'
const BANGUMI_BASE = 'https://api.bgm.tv/v0'
// Bangumi asks every client to name itself.
const BANGUMI_USER_AGENT = 'airkino/1.0 (https://github.com/bonaysoft/airkino)'
// Scores and art change slowly, and OMDb's free key allows 1,000 reads a day.
const EDGE_CACHE_TTL_SECONDS = 24 * 60 * 60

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

const OMDB_SOURCES: Record<string, MediaExternalRating['source']> = {
  'Internet Movie Database': 'imdb',
  'Rotten Tomatoes': 'rottenTomatoes',
  Metacritic: 'metacritic',
}

async function readJson<T>(provider: string, url: URL | string, init: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', ...init.headers },
      signal: AbortSignal.timeout(10_000),
      ...(init.method && init.method !== 'GET'
        ? {}
        : { cf: { cacheTtl: EDGE_CACHE_TTL_SECONDS, cacheEverything: true } }),
    } as RequestInit)
  } catch (cause) {
    throw new ResourceUpstreamError(`${provider} request failed.`, { cause })
  }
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

export async function readOmdbRatings(apiKey: string, imdbId: string) {
  const url = new URL(OMDB_BASE)
  url.searchParams.set('apikey', apiKey)
  url.searchParams.set('i', imdbId)
  const payload = await readJson<OmdbResponse>('OMDb', url)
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

export async function readFanartLogo(apiKey: string, title: FanartTitle, language: string | null) {
  const path = title.kind === 'movie' ? `movies/${title.tmdbId}` : `tv/${encodeURIComponent(title.tvdbId)}`
  const url = new URL(`${FANART_BASE}/${path}`)
  url.searchParams.set('api_key', apiKey)
  let payload: Record<string, FanartImage[] | undefined>
  try {
    payload = await readJson('fanart.tv', url)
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

export async function searchBangumi(name: string): Promise<BangumiSubject | null> {
  const url = new URL(`${BANGUMI_BASE}/search/subjects`)
  url.searchParams.set('limit', '1')
  const payload = await readJson<{ data?: BangumiSubjectResponse[] }>('Bangumi', url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': BANGUMI_USER_AGENT },
    // Type 2 is anime.
    body: JSON.stringify({ keyword: name, filter: { type: [2] } }),
  })
  const first = payload.data?.[0]
  return first ? toBangumiSubject(first) : null
}

export async function readBangumiSubject(id: number): Promise<BangumiSubject> {
  const payload = await readJson<BangumiSubjectResponse>('Bangumi', `${BANGUMI_BASE}/subjects/${id}`, {
    headers: { 'User-Agent': BANGUMI_USER_AGENT },
  })
  const subject = toBangumiSubject(payload)
  if (!subject) throw new ResourceUpstreamError('Bangumi returned no subject.')
  return subject
}

export const metadataAddonsProvider: MetadataAddonsProvider = {
  omdbRatings: readOmdbRatings,
  fanartLogo: readFanartLogo,
  bangumiSearch: searchBangumi,
  bangumiSubject: readBangumiSubject,
}
