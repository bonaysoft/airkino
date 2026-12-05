import type { MetadataCloud, MetadataProviderId, MetadataRead, MetadataReadResult } from '@server/usecases/ports'

/** AirMeta, the public metadata mirror every Airkino instance reads in the official mode. */
export const AIRMETA_ORIGIN = 'https://airmeta.tftt.cc'

/** Every provider Airkino may read through AirMeta; each must have a row on the Sources page. */
export const PROVIDER_IDS: readonly MetadataProviderId[] = [
  'tmdb',
  'musicbrainz',
  'coverartarchive',
  'openlibrary',
  'omdb',
  'fanart',
  'mdblist',
  'listenbrainz',
  'deezer',
  'applemusic',
  'kworb',
  'wikidata',
  'wikipedia',
  'tvmaze',
  'anizip',
  'bangumi',
  'qidian',
  'jjwxc',
  'doubanbook',
  'googlebooks',
]
const LISTED_TTL_MS = 10 * 60 * 1000
// AirMeta answers at most this many reads in one batch.
const BATCH_LIMIT = 50
const BATCH_TIMEOUT_MS = 8000
const UNREACHABLE_TTL_MS = 60 * 1000

interface CachedListing {
  providers: MetadataProviderId[]
  expiresAt: number
}

// One listing per origin per isolate: AirMeta changes its providers only on a deploy.
const listings = new Map<string, CachedListing>()

/**
 * AirMeta. Every provider it lists is served under `{origin}/v1/{provider}` with the
 * provider's own API shape (ADR 0006). The origin is fixed; only tests point it elsewhere.
 */
export function createMetadataCloud(
  origin: string = AIRMETA_ORIGIN,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
  { cacheListing = true }: { cacheListing?: boolean } = {},
): MetadataCloud {
  return {
    baseUrl: (provider) => `${origin}/v1/${provider}`,
    providers: () => listProviders(origin, fetchImpl, now, cacheListing),
    batch: (reads) => readBatches(origin, fetchImpl, reads),
  }
}

/**
 * Reads every path through `POST /v1/batch`, fifty to a request sent side by side, keeping their
 * order. A request AirMeta refuses or never answers fails only its own reads: each comes back with
 * the refusal's status (429 when the budget is spent), or 502 when there was no answer.
 */
async function readBatches(
  origin: string,
  fetchImpl: typeof fetch,
  reads: MetadataRead[],
): Promise<MetadataReadResult[]> {
  const chunks: MetadataRead[][] = []
  for (let start = 0; start < reads.length; start += BATCH_LIMIT) chunks.push(reads.slice(start, start + BATCH_LIMIT))
  const answers = await Promise.all(
    chunks.map((chunk) =>
      readBatch(origin, fetchImpl, chunk).catch((error: unknown) => {
        console.warn(`AirMeta batch failed: ${String(error)}`)
        const status = error instanceof BatchRefused ? error.status : 502
        return chunk.map((): MetadataReadResult => ({ status, body: null }))
      }),
    ),
  )
  return answers.flat()
}

class BatchRefused extends Error {
  constructor(readonly status: number) {
    super(`AirMeta batch refused: ${status}`)
  }
}

async function readBatch(
  origin: string,
  fetchImpl: typeof fetch,
  reads: MetadataRead[],
): Promise<MetadataReadResult[]> {
  const response = await fetchImpl(`${origin}/v1/batch`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: reads.map((read) => ({ path: `/v1/${read.provider}/${read.path}` })) }),
    signal: AbortSignal.timeout(BATCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new BatchRefused(response.status)
  }
  const payload = (await response.json()) as { responses?: unknown }
  const answers = Array.isArray(payload.responses) ? payload.responses : []
  return reads.map((_, index) => {
    const answer = answers[index] as { status?: unknown; body?: unknown } | undefined
    return { status: typeof answer?.status === 'number' ? answer.status : 502, body: answer?.body ?? null }
  })
}

async function listProviders(
  origin: string,
  fetchImpl: typeof fetch,
  now: () => number,
  cache: boolean,
): Promise<MetadataProviderId[]> {
  // Uncached, every read asks AirMeta again: for a stand-in that comes and goes between tests.
  const cached = cache ? listings.get(origin) : undefined
  if (cached && cached.expiresAt > now()) return cached.providers
  let providers: MetadataProviderId[] | null = null
  try {
    const response = await fetchImpl(`${origin}/v1/providers`, { headers: { Accept: 'application/json' } })
    if (response.ok) providers = parseProviders(await response.json())
    else await response.body?.cancel()
  } catch (error) {
    console.warn(`AirMeta providers could not be read: ${String(error)}`)
  }
  if (cache)
    listings.set(origin, {
      providers: providers ?? [],
      expiresAt: now() + (providers ? LISTED_TTL_MS : UNREACHABLE_TTL_MS),
    })
  return providers ?? []
}

function parseProviders(payload: unknown): MetadataProviderId[] | null {
  const items = (payload as { providers?: unknown } | null)?.providers
  if (!Array.isArray(items)) return null
  return items.flatMap((item) => {
    const id = (item as { id?: unknown } | null)?.id
    return PROVIDER_IDS.includes(id as MetadataProviderId) ? [id as MetadataProviderId] : []
  })
}

/** Forgets every cached listing; for tests. */
export function resetMetadataCloudListings() {
  listings.clear()
}
