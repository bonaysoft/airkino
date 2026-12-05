// Bringing titles from an import source (Douban, Trakt, a followed list) into a member's library:
// saved or watched marks, and requests for new titles when the source's policy says so. A title
// on the never-get list (the instance's or the member's own), one the library holds and one already asked for are never requested.

import { type ImportedStatus, type ImportRequestState, planImportItem } from '@server/domain/imports'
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
  RequestNeverGetError,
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
  /** Titles not requested because they are on the never-get list. */
  excluded: number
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
  const outcome: ImportOutcome = { titles: byKey.size, added: 0, saved: 0, watched: 0, requested: 0, excluded: 0 }
  const writes: ImportItemWrite[] = []
  const marked: ImportedTitle[] = []
  let actor: RequestActor | null = null

  for (const [mediaKey, title] of byKey) {
    const before = previous.get(mediaKey) ?? null
    const plan = planImportItem(before, title.status, policy)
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
    let requestState = plan.requestState
    if (plan.request) {
      actor ??= { userId, isAdmin: (await deps.membersRepo?.get(userId))?.role === 'admin' }
      const result = await requestImported(deps, env, actor, title, mediaKey)
      requestState = result.state
      if (result.state === 'requested') outcome.requested += 1
      if (result.excluded) outcome.excluded += 1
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
): Promise<{ state: ImportRequestState | null; excluded: boolean }> {
  if ((await deps.neverGetRepo?.has(mediaKey)) || (await deps.memberNeverGetRepo?.has(actor.userId, mediaKey)))
    return { state: 'skipped', excluded: true }
  if ((await heldMediaKeys(deps, [mediaKey])).has(mediaKey)) return { state: 'skipped', excluded: false }
  try {
    // A series is asked for from its first season, the way people start watching one.
    const request = await createRequest(deps, actor, {
      mediaKey,
      seasonNumber: title.kind === 'tv' ? 1 : undefined,
    })
    if (request.status === 'approved') await scheduleFulfilment(deps, env, request.id)
    return { state: 'requested', excluded: false }
  } catch (error) {
    if (error instanceof RequestNeverGetError) return { state: 'skipped', excluded: true }
    if (error instanceof RequestAlreadyOpenError || error instanceof RequestItemInvalidError)
      return { state: 'skipped', excluded: false }
    if (error instanceof RequestQuotaExceededError) return { state: null, excluded: false }
    console.warn(
      JSON.stringify({
        event: 'import.request.failed',
        mediaKey,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return { state: null, excluded: false }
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
