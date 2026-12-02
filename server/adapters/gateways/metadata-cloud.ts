import type { MetadataCloud, MetadataProviderId } from '@server/usecases/ports'

/** AirMeta, the public metadata mirror every Airkino instance reads in the official mode. */
export const AIRMETA_ORIGIN = 'https://airmeta.tftt.cc'

const PROVIDER_IDS: readonly MetadataProviderId[] = [
  'tmdb',
  'musicbrainz',
  'coverartarchive',
  'openlibrary',
  'omdb',
  'fanart',
  'mdblist',
  'listenbrainz',
  'deezer',
  'wikidata',
  'wikipedia',
  'tvmaze',
  'anizip',
]
const LISTED_TTL_MS = 10 * 60 * 1000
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
): MetadataCloud {
  return {
    baseUrl: (provider) => `${origin}/v1/${provider}`,
    providers: () => listProviders(origin, fetchImpl, now),
  }
}

async function listProviders(
  origin: string,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<MetadataProviderId[]> {
  const cached = listings.get(origin)
  if (cached && cached.expiresAt > now()) return cached.providers
  let providers: MetadataProviderId[] | null = null
  try {
    const response = await fetchImpl(`${origin}/v1/providers`, { headers: { Accept: 'application/json' } })
    if (response.ok) providers = parseProviders(await response.json())
    else await response.body?.cancel()
  } catch (error) {
    console.warn(`AirMeta providers could not be read: ${String(error)}`)
  }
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
