import { MetadataBusyError, ResourceUnavailableError, UpstreamNotFoundError } from '@server/kernel/errors'
import type { SourceTarget, TmdbTitleRef } from '@server/modules/metadata'
import { metadataCooldownUntil, noteMetadataBusy, resolveSourceTarget } from '@server/modules/metadata'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { MediaSearchItem } from '@shared/types'
import type { Deps } from './deps'
import type { TitleSummaryRecord } from './ports'

const MAX_REFRESH = 50
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const FRESH_FOR_MS = 7 * DAY_MS
const LEASE_MS = 2 * 60 * 1000

type SummaryDeps = Pick<Deps, 'titleSummariesRepo' | 'mediaProvider' | 'siteSettings' | 'defer'>
type SummaryReader = Parameters<typeof resolveSourceTarget>[2]
type SummaryResults = Map<string, PromiseSettledResult<MediaSearchItem>>

function mediaKey(title: TmdbTitleRef): string {
  return buildTmdbMediaKey(title.kind, title.tmdbId)
}

function summaryLocale(source: SourceTarget) {
  return {
    language: source.originalLanguage ? 'original' : source.language,
    isArtworkLocalized: source.localizedArtwork !== false,
  }
}

async function summarySource(deps: Deps, reader: SummaryReader) {
  try {
    return await resolveSourceTarget(deps, 'tmdb', reader)
  } catch (error) {
    if (error instanceof ResourceUnavailableError) return null
    throw error
  }
}

/** Card enrichment is optional. An absent entry lets each list show its own placeholder. */
export async function listTitleSummaries(
  deps: Deps,
  titles: readonly TmdbTitleRef[],
  reader: SummaryReader,
): Promise<SummaryResults> {
  const results: SummaryResults = new Map()
  if (titles.length === 0) return results
  const source = await summarySource(deps, reader)
  if (!source) return results

  const available = await readSnapshots(deps, source, titles)
  const missing: TmdbTitleRef[] = []
  const stale: TmdbTitleRef[] = []
  const now = Date.now()
  for (const { title, record } of available) {
    if (record?.summary) {
      results.set(record.mediaKey, { status: 'fulfilled', value: record.summary })
      if (record.readAt < now - FRESH_FOR_MS && record.retryAt <= now) stale.push(title)
    } else if (!record || record.retryAt <= now) {
      missing.push(title)
    }
  }

  const foreground = await refreshBatch(deps, source, missing)
  for (const [key, result] of foreground.results) results.set(key, result)
  const background = [...missing.slice(MAX_REFRESH), ...stale]
  if (deps.defer && (foreground.persist || background.length > 0)) {
    deps.defer(async () => {
      await foreground.persist?.()
      await refreshInBackground(deps, source, background)
    })
  } else {
    await foreground.persist?.()
  }
  return results
}

async function readSnapshots(deps: SummaryDeps, source: SourceTarget, titles: readonly TmdbTitleRef[]) {
  const distinct = new Map(titles.map((title) => [mediaKey(title), title]))
  const kept = await deps.titleSummariesRepo.list(summaryLocale(source), [...distinct.keys()])
  const byKey = new Map(kept.map((record) => [record.mediaKey, record]))
  return [...distinct].map(([key, title]) => ({ title, record: byKey.get(key) }))
}

/** Reads persisted summaries for `source`'s locale from D1 without calling the metadata provider. */
export async function readStoredTitleSummaries(
  deps: Pick<Deps, 'titleSummariesRepo'>,
  source: SourceTarget,
  mediaKeys: readonly string[],
): Promise<Map<string, MediaSearchItem>> {
  const results = new Map<string, MediaSearchItem>()
  if (mediaKeys.length === 0 || !deps.titleSummariesRepo) return results
  const distinct = [...new Set(mediaKeys)]
  try {
    const kept = await deps.titleSummariesRepo.list(summaryLocale(source), distinct)
    for (const record of kept) {
      if (record.summary) results.set(record.mediaKey, record.summary)
    }
  } catch (error) {
    console.warn(JSON.stringify({ event: 'title-summaries.read.failed', errorClass: errorName(error) }))
  }
  return results
}

export function summaryValue(result: PromiseSettledResult<MediaSearchItem> | undefined) {
  return result?.status === 'fulfilled' ? result.value : undefined
}

/** A single-title operation needs display data or the original provider error. */
export async function readTitleSummary(
  deps: SummaryDeps,
  source: SourceTarget,
  title: TmdbTitleRef,
  persist: 'immediate' | 'background' = 'immediate',
) {
  const key = mediaKey(title)
  const locale = summaryLocale(source)
  const [record] = await deps.titleSummariesRepo.list(locale, [key])
  const now = Date.now()
  if (record?.summary) {
    if (record.readAt < now - FRESH_FOR_MS && record.retryAt <= now) {
      deps.defer?.(() => refreshInBackground(deps, source, [title]))
    }
    return record.summary
  }

  const [result] = await fetchSummaries(deps, source, [title])
  if (result.status === 'rejected') throw result.reason
  const save = () => saveSnapshots(deps, [{ ...locale, mediaKey: key, summary: result.value, readAt: now, retryAt: 0 }])
  if (persist === 'background' && deps.defer) deps.defer(save)
  else await save()
  return result.value
}

/** A write can complete while a bounded slice of its titles is read and stored. */
export function warmTitleSummaries(deps: Deps, titles: readonly TmdbTitleRef[], reader: SummaryReader): void {
  if (!deps.defer || titles.length === 0) return
  deps.defer(async () => {
    try {
      const source = await summarySource(deps, reader)
      if (!source) return
      const snapshots = await readSnapshots(deps, source, titles)
      const now = Date.now()
      const due = snapshots
        .filter(({ record }) => !record || (record.retryAt <= now && record.readAt < now - FRESH_FOR_MS))
        .map(({ title }) => title)
      await refreshInBackground(deps, source, due)
    } catch (error) {
      console.warn(JSON.stringify({ event: 'title-summaries.warm.failed', errorClass: errorName(error) }))
    }
  })
}

async function refreshInBackground(deps: SummaryDeps, source: SourceTarget, titles: TmdbTitleRef[]) {
  try {
    const batch = await refreshBatch(deps, source, titles)
    await batch.persist?.()
  } catch (error) {
    console.warn(JSON.stringify({ event: 'title-summaries.refresh.failed', errorClass: errorName(error) }))
  }
}

async function refreshBatch(deps: SummaryDeps, source: SourceTarget, titles: TmdbTitleRef[]) {
  const results: SummaryResults = new Map()
  if (titles.length === 0) return { results }
  const now = Date.now()
  if ((await metadataCooldownUntil(deps, now)) !== null) return { results }

  const locale = summaryLocale(source)
  const leaseUntil = now + LEASE_MS
  const candidates = titles.slice(0, MAX_REFRESH)
  const claimed = new Set(
    await deps.titleSummariesRepo.claim(locale, candidates.map(mediaKey), now - FRESH_FOR_MS, now, leaseUntil),
  )
  const selected = candidates.filter((title) => claimed.has(mediaKey(title)))
  if (selected.length === 0) return { results }

  const answers = await fetchSummaries(deps, source, selected)
  const records: TitleSummaryRecord[] = []
  let busy: MetadataBusyError | undefined
  for (const [index, title] of selected.entries()) {
    const key = mediaKey(title)
    const result = answers[index]
    results.set(key, result)
    if (result.status === 'fulfilled') {
      records.push({ ...locale, mediaKey: key, summary: result.value, readAt: now, retryAt: 0 })
    } else {
      const { reason } = result
      if (reason instanceof MetadataBusyError && reason.retryAfterSeconds > (busy?.retryAfterSeconds ?? 0))
        busy = reason
      const delay = reason instanceof UpstreamNotFoundError ? DAY_MS : HOUR_MS
      records.push({ ...locale, mediaKey: key, summary: null, readAt: 0, retryAt: Date.now() + delay })
    }
  }
  return {
    results,
    persist: async () => {
      await saveSnapshots(deps, records, leaseUntil)
      if (busy) await noteMetadataBusy(deps, busy, Date.now())
    },
  }
}

async function fetchSummaries(deps: SummaryDeps, source: SourceTarget, titles: TmdbTitleRef[]) {
  try {
    return deps.mediaProvider.summaries
      ? await deps.mediaProvider.summaries(source, titles)
      : await Promise.allSettled(titles.map(({ kind, tmdbId }) => deps.mediaProvider.summary(source, kind, tmdbId)))
  } catch (reason) {
    return titles.map((): PromiseRejectedResult => ({ status: 'rejected', reason }))
  }
}

async function saveSnapshots(deps: SummaryDeps, records: TitleSummaryRecord[], leaseUntil?: number) {
  try {
    await deps.titleSummariesRepo.save(records, leaseUntil)
  } catch (error) {
    console.warn(JSON.stringify({ event: 'title-summaries.save.failed', errorClass: errorName(error) }))
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError'
}
