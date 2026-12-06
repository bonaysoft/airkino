// Bringing titles from an import source (Douban, Trakt, a followed list) into a member's library:
// saved or watched marks, and requests for new titles when the source's policy says so, chosen by
// when they were marked (chooseImportRequests) so a long backlog is not all requested. A title
// the library holds and one already asked for are never requested.

import {
  chooseImportRequests,
  type ImportedStatus,
  type ImportRequestState,
  planImportItem,
} from '@server/domain/imports'
import type { Env } from '@server/env'
import { buildTmdbMediaKey, parseTmdbMediaKey } from '@shared/media-key'
import type { ImportPolicy } from '@shared/types'
import type { Deps } from './deps'
import { saveLibraryState, setWatchedState } from './library'
import type { ImportItemWrite, ImportSource } from './ports'
import { scheduleFulfilment } from './request-fulfilment'
import {
  createRequest,
  type RequestActor,
  RequestAlreadyOpenError,
  RequestItemInvalidError,
  RequestQuotaExceededError,
} from './requests'
import { warmTitleSummaries } from './title-summaries'

/** One film or series a source lists. */
export interface ImportedTitle {
  kind: 'movie' | 'tv'
  tmdbId: number
  status: ImportedStatus
  /** When the source says it was added or watched. */
  at: string | null
}

export interface ImportOutcome {
  /** Distinct titles listed. */
  titles: number
  /** Titles new to the source's copy. */
  added: number
  saved: number
  watched: number
  requested: number
}

/** The D1 parameter limit, with room for the other conditions. */
const ID_CHUNK = 80

/**
 * Applies what a source lists to the member's library. `prune` forgets the source's titles that
 * are no longer listed, so one coming back counts as new again.
 */
export async function applyImport(
  deps: Deps,
  env: Env,
  userId: string,
  source: ImportSource,
  titles: readonly ImportedTitle[],
  policy: ImportPolicy,
  options: { prune: boolean },
): Promise<ImportOutcome> {
  const byKey = new Map<string, ImportedTitle>()
  for (const title of titles) {
    const mediaKey = buildTmdbMediaKey(title.kind, title.tmdbId)
    const current = byKey.get(mediaKey)
    // Watched wins over wanted when a source lists a title both ways.
    if (!current || (current.status === 'saved' && title.status === 'watched')) byKey.set(mediaKey, title)
  }
  const previous = await deps.importItemsRepo.list(source)
  const outcome: ImportOutcome = { titles: byKey.size, added: 0, saved: 0, watched: 0, requested: 0 }
  const writes: ImportItemWrite[] = []
  const marked: ImportedTitle[] = []
  let actor: RequestActor | null = null
  const plans = new Map(
    [...byKey].map(([mediaKey, title]) => [
      mediaKey,
      planImportItem(previous.get(mediaKey) ?? null, title.status, policy),
    ]),
  )
  const wanted = [...plans].filter(([, plan]) => plan.request).map(([mediaKey]) => mediaKey)
  const held = await heldMediaKeys(deps, wanted)
  // A held title is passed on, to be recorded as skipped; the rest are counted and chosen by date.
  const chosen = chooseImportRequests(
    wanted
      .filter((mediaKey) => !held.has(mediaKey))
      .map((mediaKey) => ({
        mediaKey,
        at: byKey.get(mediaKey)?.at ?? null,
        retry: previous.get(mediaKey)?.requestState === null,
      })),
    previous.size === 0,
    Date.now(),
  )
  for (const mediaKey of held) chosen.add(mediaKey)

  for (const [mediaKey, title] of byKey) {
    const before = previous.get(mediaKey) ?? null
    const plan = plans.get(mediaKey) ?? planImportItem(before, title.status, policy)
    if (!before) outcome.added += 1
    const resource = { mediaKey, kind: title.kind }
    if (plan.save || plan.watch) marked.push(title)
    if (plan.save) {
      await saveLibraryState(deps, userId, resource, title.at ?? undefined, { prefetch: false })
      outcome.saved += 1
    }
    if (plan.watch) {
      await setWatchedState(deps, userId, resource, true, title.at ?? undefined, { prefetch: false })
      outcome.watched += 1
    }
    // A wanted title the sync did not choose is not requested, now or on a later sync.
    let requestState = plan.request && !chosen.has(mediaKey) ? 'none' : plan.requestState
    if (plan.request && chosen.has(mediaKey)) {
      actor ??= { userId, isAdmin: (await deps.membersRepo?.get(userId))?.role === 'admin' }
      requestState = await requestImported(deps, env, actor, title, mediaKey)
      if (requestState === 'requested') outcome.requested += 1
    }
    if (!before || before.status !== title.status || before.requestState !== requestState) {
      writes.push({ mediaKey, status: title.status, requestState })
    }
  }
  if (writes.length > 0) await deps.importItemsRepo.upsert(source, writes, new Date().toISOString())
  if (options.prune) await deps.importItemsRepo.removeMissing(source, [...byKey.keys()])
  warmTitleSummaries(deps, marked, { userId })
  return outcome
}

/** Asks for an imported title, unless it must not or need not be; null leaves it for a later sync. */
async function requestImported(
  deps: Deps,
  env: Env,
  actor: RequestActor,
  title: ImportedTitle,
  mediaKey: string,
): Promise<ImportRequestState | null> {
  if ((await heldMediaKeys(deps, [mediaKey])).has(mediaKey)) return 'skipped'
  try {
    // A series is asked for from its first season, the way people start watching one.
    const request = await createRequest(deps, actor, {
      mediaKey,
      seasonNumber: title.kind === 'tv' ? 1 : undefined,
    })
    if (request.status === 'approved') await scheduleFulfilment(deps, env, request.id)
    return 'requested'
  } catch (error) {
    if (error instanceof RequestAlreadyOpenError || error instanceof RequestItemInvalidError) return 'skipped'
    if (error instanceof RequestQuotaExceededError) return null
    console.warn(
      JSON.stringify({
        event: 'import.request.failed',
        mediaKey,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return null
  }
}

/** The film and series keys among `mediaKeys` the library holds files for. */
export async function heldMediaKeys(deps: Deps, mediaKeys: readonly string[]): Promise<Set<string>> {
  const movies: number[] = []
  const series: number[] = []
  for (const key of mediaKeys) {
    const parsed = parseTmdbMediaKey(key)
    if (parsed?.kind === 'movie') movies.push(parsed.tmdbId)
    if (parsed?.kind === 'tv') series.push(parsed.tmdbId)
  }
  const held = new Set<string>()
  for (let start = 0; start < movies.length; start += ID_CHUNK) {
    for (const file of await deps.mediaFilesRepo.listByTitles('movie', movies.slice(start, start + ID_CHUNK)))
      if (file.tmdbId) held.add(buildTmdbMediaKey('movie', file.tmdbId))
  }
  for (let start = 0; start < series.length; start += ID_CHUNK) {
    for (const count of await deps.mediaFilesRepo.countSeriesEpisodes(series.slice(start, start + ID_CHUNK)))
      held.add(buildTmdbMediaKey('tv', count.tmdbId))
  }
  return held
}
