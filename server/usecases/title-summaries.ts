import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaSearchItem } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import type { SourceTarget, TitleSummaryRecord, TmdbTitleRef } from './ports'

const MAX_REFRESH = 50
const FRESH_FOR_MS = 24 * 60 * 60 * 1000

type SummaryDeps = Pick<Deps, 'titleSummariesRepo' | 'mediaProvider' | 'instanceSettingsRepo' | 'defer'>
type SummaryReader = Parameters<typeof resolveSourceTarget>[2]
type Persist = 'immediate' | 'background'

function mediaKey(title: TmdbTitleRef): string {
  return buildTmdbMediaKey(title.kind, title.tmdbId)
}

function summaryLocale(source: SourceTarget) {
  return {
    language: source.originalLanguage ? 'original' : source.language,
    isArtworkLocalized: source.localizedArtwork !== false,
  }
}

/** Localized card data for many titles, keyed by media key. Provider failures remain per title. */
export async function listTitleSummaries(
  deps: Deps,
  titles: readonly TmdbTitleRef[],
  reader: SummaryReader,
): Promise<Map<string, PromiseSettledResult<MediaSearchItem>>> {
  if (titles.length === 0) return new Map()
  return readTitleSummaries(deps, await resolveSourceTarget(deps, 'tmdb', reader), titles)
}

export async function readTitleSummaries(
  deps: SummaryDeps,
  source: SourceTarget,
  titles: readonly TmdbTitleRef[],
  persist: Persist = 'immediate',
): Promise<Map<string, PromiseSettledResult<MediaSearchItem>>> {
  if (titles.length === 0) return new Map()
  const distinct = new Map(titles.map((title) => [mediaKey(title), title]))
  const kept = await deps.titleSummariesRepo.list(summaryLocale(source), [...distinct.keys()])
  const results = new Map<string, PromiseSettledResult<MediaSearchItem>>()
  const stale: TmdbTitleRef[] = []
  const now = Date.now()
  for (const record of kept) {
    const title = distinct.get(record.mediaKey)
    if (title && record.readAt < now - FRESH_FOR_MS) stale.push(title)
    results.set(record.mediaKey, { status: 'fulfilled', value: record.summary })
    distinct.delete(record.mediaKey)
  }

  const missing = [...distinct.values()]
  for (const [key, result] of await fetchSummaries(deps, source, missing, persist)) results.set(key, result)
  if (stale.length > 0 && deps.defer) {
    deps.defer(() => refreshInBackground(deps, source, stale.slice(0, MAX_REFRESH)))
  }
  return results
}

export function summaryValue(result: PromiseSettledResult<MediaSearchItem> | undefined) {
  return result?.status === 'fulfilled' ? result.value : undefined
}

export async function readTitleSummary(
  deps: SummaryDeps,
  source: SourceTarget,
  title: TmdbTitleRef,
  persist?: Persist,
) {
  const results = await readTitleSummaries(deps, source, [title], persist)
  const result = results.get(mediaKey(title))
  if (!result) throw new Error('Missing title summary result.')
  if (result.status === 'rejected') throw result.reason
  return result.value
}

/** A write can complete while card data for its titles is read and stored. */
export function warmTitleSummaries(deps: Deps, titles: readonly TmdbTitleRef[], reader: SummaryReader): void {
  if (!deps.defer || titles.length === 0) return
  deps.defer(async () => {
    try {
      const source = await resolveSourceTarget(deps, 'tmdb', reader)
      const kept = await deps.titleSummariesRepo.list(summaryLocale(source), titles.map(mediaKey))
      const fresh = new Set(kept.filter((row) => row.readAt >= Date.now() - FRESH_FOR_MS).map((row) => row.mediaKey))
      await refreshInBackground(
        deps,
        source,
        titles.filter((title) => !fresh.has(mediaKey(title))),
      )
    } catch (error) {
      console.warn(JSON.stringify({ event: 'title-summaries.warm.failed', errorClass: errorName(error) }))
    }
  })
}

async function refreshInBackground(deps: SummaryDeps, source: SourceTarget, titles: TmdbTitleRef[]) {
  try {
    for (let start = 0; start < titles.length; start += MAX_REFRESH) {
      if ((await metadataCooldownUntil(deps, Date.now())) !== null) break
      const results = await fetchSummaries(deps, source, titles.slice(start, start + MAX_REFRESH))
      for (const result of results.values()) {
        if (result.status === 'rejected' && (await noteMetadataBusy(deps, result.reason, Date.now()))) return
      }
    }
  } catch (error) {
    console.warn(JSON.stringify({ event: 'title-summaries.refresh.failed', errorClass: errorName(error) }))
  }
}

async function fetchSummaries(
  deps: SummaryDeps,
  source: SourceTarget,
  titles: TmdbTitleRef[],
  persist: Persist = 'immediate',
) {
  const results = new Map<string, PromiseSettledResult<MediaSearchItem>>()
  if (titles.length === 0) return results
  // Use the start of the read so an older concurrent response cannot replace a newer snapshot.
  const readAt = Date.now()
  const answers = deps.mediaProvider.summaries
    ? await deps.mediaProvider.summaries(source, titles)
    : await Promise.allSettled(titles.map(({ kind, tmdbId }) => deps.mediaProvider.summary(source, kind, tmdbId)))
  const locale = summaryLocale(source)
  const records: TitleSummaryRecord[] = []
  for (const [index, title] of titles.entries()) {
    const result = answers[index]
    const key = mediaKey(title)
    results.set(key, result)
    if (result.status === 'fulfilled') records.push({ mediaKey: key, ...locale, summary: result.value, readAt })
  }
  if (records.length === 0) return results
  if (persist === 'background' && deps.defer) {
    deps.defer(() =>
      deps.titleSummariesRepo.save(records).catch((error: unknown) => {
        console.warn(JSON.stringify({ event: 'title-summaries.save.failed', errorClass: errorName(error) }))
      }),
    )
  } else {
    await deps.titleSummariesRepo.save(records)
  }
  return results
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError'
}
