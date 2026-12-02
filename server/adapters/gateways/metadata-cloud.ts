import type { MetadataCloudConfig } from '@server/config'
import type { MetadataCloud, MetadataProviderId } from '@server/usecases/ports'

const PROVIDER_IDS: readonly MetadataProviderId[] = ['tmdb', 'musicbrainz', 'coverartarchive', 'openlibrary']
const LISTED_TTL_MS = 10 * 60 * 1000
const UNREACHABLE_TTL_MS = 60 * 1000

interface CachedListing {
  providers: MetadataProviderId[]
  expiresAt: number
}

// One listing per cloud origin per isolate: the cloud changes its providers only on a deploy.
const listings = new Map<string, CachedListing>()

/**
 * The Airkino cloud metadata mirror. Every provider it lists is served under
 * `{origin}/v1/{provider}` with the provider's own API shape (ADR 0005). A deployment that
 * still sets only the deprecated TMDB base URL gets a cloud that mirrors TMDB alone.
 */
export function createMetadataCloud(
  config: MetadataCloudConfig,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): MetadataCloud | undefined {
  const { origin, legacyTmdbBaseUrl } = config
  if (origin) {
    return {
      baseUrl: (provider) => `${origin}/v1/${provider}`,
      providers: () => listProviders(origin, fetchImpl, now),
    }
  }
  if (legacyTmdbBaseUrl) {
    return {
      baseUrl: (provider) => (provider === 'tmdb' ? legacyTmdbBaseUrl : undefined),
      providers: async () => ['tmdb'],
    }
  }
  return undefined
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
    console.warn(`Airkino cloud metadata providers could not be read: ${String(error)}`)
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
