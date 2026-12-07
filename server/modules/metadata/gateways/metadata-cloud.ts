import { MetadataBusyError } from '@server/kernel/errors'
import type { MetadataCloud, MetadataProviderId, MetadataRead, MetadataReadOptions, MetadataReadResult } from '../ports'
import { AIRMETA_ORIGIN, type MetadataDestination } from './airmeta-transport'

export { AIRMETA_ORIGIN } from './airmeta-transport'

/** Every provider Airkino may read through AirMeta; each must have a row on the Sources page. */
export const PROVIDER_IDS: readonly MetadataProviderId[] = [
  'tmdb',
  'musicbrainz',
  'openlibrary',
  'omdb',
  'fanart',
  'mdblist',
  'tvmaze',
  'anizip',
  'bangumi',
  'doubanbook',
]
const LISTED_TTL_MS = 10 * 60 * 1000
// AirMeta answers at most this many reads in one batch.
const BATCH_LIMIT = 50
const BATCH_TIMEOUT_MS = 8000
const UNREACHABLE_TTL_MS = 60 * 1000
// How long AirMeta is left alone after a 429 that names no Retry-After: its budget is per minute.
const DEFAULT_RETRY_AFTER_SECONDS = 60
const MAX_RETRY_AFTER_SECONDS = 15 * 60

interface CachedListing {
  providers: MetadataProviderId[]
  expiresAt: number
}

// One listing per origin per isolate: AirMeta changes its providers only on a deploy.
const listings = new Map<string, CachedListing>()

/** Called when AirMeta says it is busy, with how long to leave it alone. */
export type MetadataBusyListener = (retryAfterSeconds: number) => Promise<void> | void

/**
 * The error a read of AirMeta answered 429 becomes, carrying its Retry-After; null for any other
 * answer. Every adapter that GETs AirMeta passes its response through this.
 */
export function metadataBusyError(response: Response): MetadataBusyError | null {
  if (response.status !== 429) return null
  return new MetadataBusyError(retryAfterSeconds(response.headers.get('Retry-After')))
}

/** Throws the busy error when AirMeta answered 429; drops the body first. */
export async function throwIfMetadataBusy(
  response: Response,
  requestUrl: URL | string,
  destination: MetadataDestination = AIRMETA_ORIGIN,
): Promise<void> {
  const origin = typeof destination === 'string' ? destination : destination.origin
  const busy = metadataBusyError(response)
  if (!busy || new URL(response.url || requestUrl).origin !== origin) return
  await response.body?.cancel()
  throw busy
}

function retryAfterSeconds(header: string | null): number {
  const seconds = Number(header)
  return header && Number.isFinite(seconds) && seconds > 0
    ? Math.min(Math.ceil(seconds), MAX_RETRY_AFTER_SECONDS)
    : DEFAULT_RETRY_AFTER_SECONDS
}

/**
 * AirMeta. Every provider it lists is served under `{origin}/v1/{provider}` with the
 * provider's own API shape (ADR 0006). The origin is fixed; only tests point it elsewhere.
 */
export function createMetadataCloud(
  origin: string = AIRMETA_ORIGIN,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
  { cacheListing = true, onBusy }: { cacheListing?: boolean; onBusy?: MetadataBusyListener } = {},
): MetadataCloud {
  // Callers that ask while the listing is being read share that read. The read belongs to the
  // request that started it, so only that request's callers share it: a Worker cannot wait on
  // another request's I/O, which is cancelled when that request ends.
  let listingRead: Promise<MetadataProviderId[]> | null = null
  return {
    baseUrl: (provider) => `${origin}/v1/${provider}`,
    providers(options) {
      listingRead ??= listProviders(origin, fetchImpl, now, cacheListing, options, onBusy).finally(() => {
        listingRead = null
      })
      return listingRead
    },
    batch: async (reads, options) => {
      const results = await readBatches(origin, fetchImpl, reads, options?.signal, options?.timeoutMs)
      const busySeconds = results.reduce((max, result) => Math.max(max, result.retryAfterSeconds ?? 0), 0)
      options?.signal?.throwIfAborted()
      if (busySeconds > 0) await reportBusy(options?.onBusy ?? onBusy, busySeconds)
      return results
    },
  }
}

async function reportBusy(onBusy: MetadataBusyListener | undefined, seconds: number) {
  try {
    await onBusy?.(seconds)
  } catch (error) {
    console.warn(`AirMeta busy signal could not be recorded: ${String(error)}`)
  }
}

/**
 * Reads every path through `POST /v1/batch`, fifty to a request sent side by side, keeping their
 * order. A request AirMeta refuses or never answers fails only its own reads: each comes back with
 * the refusal's status (429 when the budget is spent), or 502 when there was no answer, marked
 * `unanswered` so that a caller can tell them from what AirMeta said about each read.
 */
async function readBatches(
  origin: string,
  fetchImpl: typeof fetch,
  reads: MetadataRead[],
  signal?: AbortSignal,
  timeoutMs = BATCH_TIMEOUT_MS,
): Promise<MetadataReadResult[]> {
  const chunks: MetadataRead[][] = []
  for (let start = 0; start < reads.length; start += BATCH_LIMIT) chunks.push(reads.slice(start, start + BATCH_LIMIT))
  const answers = await Promise.all(
    chunks.map((chunk) =>
      readBatch(origin, fetchImpl, chunk, timeoutMs, signal).catch((error: unknown) => {
        if (!signal?.aborted) console.warn(`AirMeta batch failed: ${String(error)}`)
        if (error instanceof BatchRefused) {
          return chunk.map(
            (): MetadataReadResult => ({
              status: error.status,
              body: null,
              unanswered: true,
              ...(error.busySeconds !== undefined ? { retryAfterSeconds: error.busySeconds } : {}),
            }),
          )
        }
        return chunk.map((): MetadataReadResult => ({ status: 502, body: null, unanswered: true }))
      }),
    ),
  )
  return answers.flat()
}

class BatchRefused extends Error {
  constructor(
    readonly status: number,
    readonly busySeconds: number | undefined,
  ) {
    super(`AirMeta batch refused: ${status}`)
  }
}

async function readBatch(
  origin: string,
  fetchImpl: typeof fetch,
  reads: MetadataRead[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<MetadataReadResult[]> {
  const response = await fetchImpl(`${origin}/v1/batch`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: reads.map((read) => ({ path: `/v1/${read.provider}/${read.path}` })) }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
  })
  const fromAirMeta = !response.url || new URL(response.url).origin === origin
  if (!response.ok) {
    await response.body?.cancel()
    throw new BatchRefused(response.status, fromAirMeta ? metadataBusyError(response)?.retryAfterSeconds : undefined)
  }
  const payload = (await response.json()) as { responses?: unknown }
  const answers = Array.isArray(payload.responses) ? payload.responses : []
  return reads.map((_, index) => {
    const answer = answers[index] as { status?: unknown; body?: unknown } | undefined
    const status = typeof answer?.status === 'number' ? answer.status : 502
    return {
      status,
      body: answer?.body ?? null,
      ...(fromAirMeta && status === 429 ? { retryAfterSeconds: DEFAULT_RETRY_AFTER_SECONDS } : {}),
    }
  })
}

async function listProviders(
  origin: string,
  fetchImpl: typeof fetch,
  now: () => number,
  cache: boolean,
  options: MetadataReadOptions | undefined,
  onBusy: MetadataBusyListener | undefined,
): Promise<MetadataProviderId[]> {
  // Uncached, every read asks AirMeta again: for a stand-in that comes and goes between tests.
  const cached = cache ? listings.get(origin) : undefined
  if (cached && cached.expiresAt > now()) return cached.providers
  let providers: MetadataProviderId[] | null = null
  try {
    const response = await fetchImpl(`${origin}/v1/providers`, {
      headers: { Accept: 'application/json' },
      signal: options?.signal,
    })
    if (response.ok) providers = parseProviders(await response.json())
    else {
      const busy = !response.url || new URL(response.url).origin === origin ? metadataBusyError(response) : null
      await response.body?.cancel()
      options?.signal?.throwIfAborted()
      if (busy) {
        await reportBusy(options?.onBusy ?? onBusy, busy.retryAfterSeconds)
        if (cached) cached.expiresAt = now() + busy.retryAfterSeconds * 1000
        return cached?.providers ?? []
      }
    }
  } catch (error) {
    options?.signal?.throwIfAborted()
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
