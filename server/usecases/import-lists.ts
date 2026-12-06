// List links (settings.html › Imports): a member follows a public list on Letterboxd, TMDB or
// MDBList. Each sync saves its titles to their library, and under the `request` policy asks
// for the ones new to the list; the library is respected. Lists sync daily
// or weekly from the six-hourly cron, and at once when added or when the member asks.

import { type ImportListRef, isImdbLink, parseImportListUrl } from '@server/domain/imports'
import type { Env } from '@server/env'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type { TmdbTitleRef } from '@server/modules/metadata'
import { resolveSourceTarget } from '@server/modules/metadata'
import { dispatchJob, enqueueJob, type Job, type JobOutcome } from '@server/modules/platform'
import { buildTmdbMediaKey, parseTmdbMediaKey } from '@shared/media-key'
import type {
  ImportListFrequency,
  ImportListInput,
  ImportListProvider,
  ImportListSummary,
  ImportPolicy,
} from '@shared/types'
import type { Deps } from './deps'
import { assertWithinLimit } from './editions'
import { applyImport, heldMediaKeys, type ImportedTitle } from './imports'
import type { ImportListEntry, ImportListRecord } from './ports'

/** How many Letterboxd films one run looks up; a long list continues in the next run. */
export const RESOLVE_BUDGET = 150

const FREQUENCY_MS: Record<ImportListFrequency, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
}

/** The link is not a public list on a supported site. */
export class ImportListUrlError extends Error {
  /** `imdb` when the link is on IMDb, which is imported through MDBList. */
  readonly reason: 'unsupported' | 'imdb'

  constructor(reason: 'unsupported' | 'imdb' = 'unsupported') {
    super(
      reason === 'imdb'
        ? 'IMDb lists are not read directly. Import the list into MDBList (mdblist.com) and paste the MDBList link.'
        : 'Paste the link of a public list on Letterboxd, TMDB or MDBList.',
    )
    this.reason = reason
  }
}

export async function listImportLists(deps: Deps, userId: string): Promise<ImportListSummary[]> {
  return (await deps.importListsRepo.list(userId)).map(toSummary)
}

export async function addImportList(deps: Deps, userId: string, input: ImportListInput): Promise<ImportListSummary> {
  const ref = parseImportListUrl(input.url)
  if (!ref) throw new ImportListUrlError(isImdbLink(input.url) ? 'imdb' : 'unsupported')
  // Community syncs one list link across the library (ADR 0010).
  await assertWithinLimit(deps, 'listLinks')
  const now = new Date().toISOString()
  const record: ImportListRecord = {
    id: crypto.randomUUID(),
    userId,
    provider: ref.provider,
    externalId: ref.externalId,
    url: ref.url,
    title: placeholderTitle(ref),
    frequency: input.frequency,
    policy: input.policy,
    itemCount: 0,
    inLibraryCount: 0,
    lastSyncedAt: null,
    lastError: null,
    lastResult: null,
    createdAt: now,
    updatedAt: now,
  }
  if (!(await deps.importListsRepo.create(record))) throw new ResourceConflictError('You already follow this list.')
  await queueImportListSync(deps, userId, record.id)
  return toSummary(record)
}

export async function updateImportList(
  deps: Deps,
  userId: string,
  id: string,
  input: { frequency?: ImportListFrequency; policy?: ImportPolicy },
): Promise<ImportListSummary> {
  const record = await deps.importListsRepo.update(userId, id, input, new Date().toISOString())
  if (!record) throw new ResourceNotFoundError('List not found.')
  return toSummary(record)
}

export async function deleteImportList(deps: Deps, userId: string, id: string): Promise<void> {
  if (!(await deps.importListsRepo.delete(userId, id))) throw new ResourceNotFoundError('List not found.')
}

/** Queues a sync of the list now; returns the list as it stands. */
export async function requestImportListSync(deps: Deps, userId: string, id: string): Promise<ImportListSummary> {
  const list = await deps.importListsRepo.get(userId, id)
  if (!list) throw new ResourceNotFoundError('List not found.')
  await queueImportListSync(deps, userId, id)
  return toSummary(list)
}

/** Queues the lists whose daily or weekly sync is due. */
export async function syncDueImportLists(deps: Deps, now = Date.now()): Promise<number> {
  const due = (await deps.importListsRepo.listAll()).filter(
    (list) => !list.lastSyncedAt || now - Date.parse(list.lastSyncedAt) >= FREQUENCY_MS[list.frequency] - 60 * 60_000,
  )
  for (const list of due) await queueImportListSync(deps, list.userId, list.id)
  return due.length
}

/** What a list sync job is told: whose list. */
interface ImportListSyncPayload {
  userId: string
  listId: string
}

/** Queues a sync of the list, or wakes the one already waiting for it. */
async function queueImportListSync(deps: Deps, userId: string, listId: string): Promise<void> {
  const { job } = await enqueueJob<ImportListSyncPayload>(deps, {
    kind: 'import_list_sync',
    dedupeKey: listId,
    payload: { userId, listId },
    requestedByUserId: userId,
  })
  if (job.status === 'queued') await dispatchJob(deps, job)
}

/** Runs a list sync job. A long Letterboxd list is looked up over several runs. */
export async function runImportListSyncJob(deps: Deps, env: Env, job: Job): Promise<JobOutcome> {
  const { userId, listId } = (job as Job<ImportListSyncPayload>).payload
  const more = await syncImportList(deps, env, userId, listId)
  return more ? { status: 'queued', runAfter: Date.now() + 5_000 } : { status: 'succeeded' }
}

/**
 * Reads the list and applies it. Returns true when titles are still to be looked up, so the
 * caller runs it again; titles dropped from the list are forgotten only once it is complete.
 */
export async function syncImportList(deps: Deps, env: Env, userId: string, id: string): Promise<boolean> {
  const list = await deps.importListsRepo.get(userId, id)
  if (!list) return false
  const now = () => new Date().toISOString()
  try {
    const fetched = await fetchList(deps, list)
    const resolved = await resolveEntries(deps, fetched.entries)
    const titles = resolved.titles.map(
      (title): ImportedTitle => ({ kind: title.kind, tmdbId: title.tmdbId, status: 'saved', at: null }),
    )
    const outcome = await applyImport(deps, env, userId, { listId: list.id }, titles, list.policy, {
      prune: !resolved.more,
    })
    const keys = [...new Set(resolved.titles.map((title) => buildTmdbMediaKey(title.kind, title.tmdbId)))]
    const held = await heldMediaKeys(deps, keys)
    await deps.importListsRepo.markSynced(
      list.id,
      {
        title: fetched.title || list.title,
        itemCount: keys.length + resolved.pending,
        inLibraryCount: held.size,
        result: {
          scanned: fetched.entries.length,
          added: outcome.added,
          requested: outcome.requested,
          unmatched: resolved.unmatched,
        },
      },
      now(),
    )
    return resolved.more
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'import_list.sync.failed',
        listId: list.id,
        provider: list.provider,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    await deps.importListsRepo.markSynced(
      list.id,
      { error: error instanceof Error ? error.message : 'The list could not be read.' },
      now(),
    )
    return false
  }
}

async function fetchList(deps: Deps, list: ImportListRecord): Promise<{ title: string; entries: ImportListEntry[] }> {
  if (list.provider !== 'tmdb') return deps.importListFetcher.fetch(list.provider, list.externalId)
  const found = await deps.mediaProvider.list(await resolveSourceTarget(deps, 'tmdb'), list.externalId)
  if (!found) throw new Error('The list was not found. Is it public?')
  return { title: found.name, entries: found.items.map((item) => ({ type: 'tmdb', ...item })) }
}

/**
 * Turns entries into TMDB titles. Letterboxd films are looked up once and cached; at most RESOLVE_BUDGET new look-ups run at a time.
 */
async function resolveEntries(deps: Deps, entries: ImportListEntry[]) {
  const now = new Date().toISOString()
  const titles: TmdbTitleRef[] = []
  const refs = entries.flatMap((entry) => (entry.type === 'tmdb' ? [] : [refOf(entry)]))
  const cached = await deps.importRefCache.get(refs)
  const fresh: Array<{ ref: string; mediaKey: string | null }> = []
  let unmatched = 0
  let pending = 0
  let budget = RESOLVE_BUDGET
  for (const entry of entries) {
    if (entry.type === 'tmdb') {
      titles.push({ kind: entry.kind, tmdbId: entry.tmdbId })
      continue
    }
    const ref = refOf(entry)
    let mediaKey = cached.get(ref)?.mediaKey
    if (mediaKey === undefined) {
      if (budget <= 0) {
        pending += 1
        continue
      }
      budget -= 1
      let found: TmdbTitleRef | null
      try {
        found = await deps.importListFetcher.resolveLetterboxdFilm(entry.slug)
      } catch {
        // Looked up again in a later run.
        pending += 1
        continue
      }
      mediaKey = found ? buildTmdbMediaKey(found.kind, found.tmdbId) : null
      fresh.push({ ref, mediaKey })
      cached.set(ref, { mediaKey, resolvedAt: now })
    }
    if (!mediaKey) {
      unmatched += 1
      continue
    }
    const parsed = parseTmdbMediaKey(mediaKey)
    if (parsed) titles.push(parsed)
  }
  if (fresh.length > 0) await deps.importRefCache.put(fresh, now)
  // Run again only while look-ups make progress, so a site that keeps refusing cannot loop.
  return { titles, unmatched, pending, more: pending > 0 && fresh.length > 0 }
}

function refOf(entry: Exclude<ImportListEntry, { type: 'tmdb' }>): string {
  return `letterboxd:${entry.slug}`
}

const PROVIDER_NAMES: Record<ImportListProvider, string> = {
  letterboxd: 'Letterboxd',
  tmdb: 'TMDB',
  mdblist: 'MDBList',
}

/** What a list is called until its first sync reads its real name. */
function placeholderTitle(ref: ImportListRef): string {
  return `${PROVIDER_NAMES[ref.provider]} ${ref.externalId}`
}

function toSummary(record: ImportListRecord): ImportListSummary {
  return {
    id: record.id,
    provider: record.provider,
    url: record.url,
    title: record.title,
    frequency: record.frequency,
    policy: record.policy,
    itemCount: record.itemCount,
    inLibraryCount: record.inLibraryCount,
    lastSyncedAt: record.lastSyncedAt,
    lastError: record.lastError,
    lastResult: record.lastResult,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}
