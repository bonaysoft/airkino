import { patchStringMap } from '@server/domain/connection-patch'
import {
  BUILTIN_KNABEN_INDEXER_ID,
  type ConnectionPatch,
  type IndexerActivity,
  type IndexerDetails,
  type IndexerHealth,
  type IndexerInput,
  type IndexerMediaKind,
  type IndexerSearchItem,
  type IndexerSummary,
} from '@shared/types'
import type { Deps } from './deps'
import { assertWithinLimit } from './editions'
import {
  IndexerNotConfiguredError,
  type IndexerRecord,
  IndexerSearchError,
  type IndexerSearchInput,
  StaleWriteError,
} from './ports'
import { ResourceConflictError } from './resource-errors'

export async function listIndexers(deps: Deps): Promise<IndexerSummary[]> {
  await deps.indexersRepo.ensureBuiltinKnaben?.()
  const records = await deps.indexersRepo.list()
  return records.map(toSummary)
}

export async function getIndexer(deps: Deps, id: string): Promise<IndexerDetails | null> {
  if (id === BUILTIN_KNABEN_INDEXER_ID) await deps.indexersRepo.ensureBuiltinKnaben?.()
  const record = await deps.indexersRepo.get(id)
  return record ? toDetails(record) : null
}

export async function getIndexerHealth(deps: Deps, id: string): Promise<IndexerHealth | null> {
  if (id === BUILTIN_KNABEN_INDEXER_ID) await deps.indexersRepo.ensureBuiltinKnaben?.()
  const record = await deps.indexersRepo.get(id)
  return record
    ? { status: record.healthStatus, message: record.healthMessage, checkedAt: record.healthCheckedAt }
    : null
}

export async function createIndexer(deps: Deps, input: IndexerInput): Promise<IndexerSummary> {
  await assertWithinLimit(deps, 'indexers')
  return toSummary(await deps.indexersRepo.create(input))
}

export async function updateIndexer(
  deps: Deps,
  id: string,
  input: ConnectionPatch<IndexerInput>,
): Promise<IndexerSummary | null> {
  if (id === BUILTIN_KNABEN_INDEXER_ID) await deps.indexersRepo.ensureBuiltinKnaben?.()
  const current = await deps.indexersRepo.get(id)
  if (!current) return null
  const merged: IndexerInput = {
    description: input.description === null ? undefined : (input.description ?? current.description ?? undefined),
    kind: current.id === BUILTIN_KNABEN_INDEXER_ID ? current.kind : (input.kind ?? current.kind),
    endpoint: input.endpoint ?? current.config.endpoint,
    credentials: patchStringMap(current.config.credentials, input.credentials),
    options: patchStringMap(current.config.options, input.options),
    enabled: input.enabled ?? current.enabled,
    priority: input.priority ?? current.priority,
    mediaKinds: input.mediaKinds ?? current.mediaKinds,
  }
  const record = await deps.indexersRepo.update(id, merged, current.updatedAt)
  if (!record) throw new StaleWriteError()
  return record ? toSummary(record) : null
}

export async function deleteIndexer(deps: Deps, id: string): Promise<boolean> {
  if (id === BUILTIN_KNABEN_INDEXER_ID) {
    throw new ResourceConflictError('The built-in Knaben indexer cannot be deleted; disable it instead.')
  }
  const current = await deps.indexersRepo.get(id)
  if (!current) return false
  const deleted = await deps.indexersRepo.delete(id, current.updatedAt)
  if (!deleted && (await deps.indexersRepo.get(id))) throw new StaleWriteError()
  return deleted
}

export async function searchIndexers(deps: Deps, input: IndexerSearchInput): Promise<IndexerSearchItem[]> {
  await deps.indexersRepo.ensureBuiltinKnaben?.()
  const rows = await deps.indexersRepo.listEnabled()
  if (rows.length === 0) throw new IndexerNotConfiguredError()

  return searchEnabledIndexers(deps, rows, input)
}

async function searchEnabledIndexers(
  deps: Deps,
  rows: IndexerRecord[],
  input: IndexerSearchInput,
): Promise<IndexerSearchItem[]> {
  const results = await Promise.allSettled(rows.map((row) => deps.indexerGateways[row.kind].search(row.config, input)))
  const hasSuccessfulSearch = results.some((result) => result.status === 'fulfilled')

  results.forEach((result, index) => {
    if (result.status !== 'rejected') return
    const row = rows[index]
    const reason = result.reason
    console.warn(
      JSON.stringify({
        event: 'indexer.search.failed',
        indexerId: row.id,
        indexerKind: row.kind,
        errorClass: reason instanceof Error ? reason.name : 'UnknownError',
        message: reason instanceof Error ? reason.message : 'Indexer search failed.',
        degraded: hasSuccessfulSearch,
      }),
    )
  })

  const items = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
  if (items.length > 0) return items

  if (hasSuccessfulSearch) return []

  const firstError = results.find((result) => result.status === 'rejected')
  if (firstError?.status === 'rejected' && firstError.reason instanceof Error) {
    throw firstError.reason
  }
  throw new Error('Indexer search failed.')
}

export async function checkIndexerHealth(deps: Deps, id: string): Promise<IndexerHealth | null> {
  if (id === BUILTIN_KNABEN_INDEXER_ID) await deps.indexersRepo.ensureBuiltinKnaben?.()
  const indexer = await deps.indexersRepo.get(id)
  if (!indexer) return null

  const checkedAt = new Date().toISOString()
  const result = await probeAndRecord(deps, indexer)
  const updated = await deps.indexersRepo.setHealth(id, { ...result, checkedAt })
  if (!updated) return null

  return {
    status: updated.healthStatus === 'online' ? 'online' : 'offline',
    message: updated.healthMessage || result.message,
    checkedAt: updated.healthCheckedAt || checkedAt,
  }
}

function toSummary(record: IndexerRecord): IndexerSummary {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    endpoint: record.config.endpoint,
    enabled: record.enabled,
    builtIn: record.id === BUILTIN_KNABEN_INDEXER_ID,
    healthStatus: record.healthStatus,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt,
    priority: record.priority,
    mediaKinds: record.mediaKinds,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toDetails(record: IndexerRecord): IndexerDetails {
  return {
    ...toSummary(record),
    credentials: record.config.credentials,
    options: record.config.options,
  }
}

/** How long probe and search records are kept. */
export const INDEXER_CHECK_RETENTION_MS = 8 * 24 * 3_600_000
const HISTORY_MS = 24 * 3_600_000
const WEEK_MS = 7 * 24 * 3_600_000

/** Probes every enabled indexer and records the outcome (the scheduled health check). */
export async function probeEnabledIndexers(deps: Deps, now = Date.now()): Promise<void> {
  await deps.indexersRepo.ensureBuiltinKnaben?.()
  const rows = await deps.indexersRepo.listEnabled()
  await Promise.all(
    rows.map(async (indexer) => {
      const result = await probeAndRecord(deps, indexer)
      await deps.indexersRepo.setHealth(indexer.id, { ...result, checkedAt: new Date().toISOString() })
    }),
  )
  await deps.indexerChecksRepo?.deleteBefore(now - INDEXER_CHECK_RETENTION_MS)
}

/** Every indexer's probes of the last day and its fulfilment searches of the last week. */
export async function listIndexerActivity(deps: Deps, now: number): Promise<IndexerActivity[]> {
  await deps.indexersRepo.ensureBuiltinKnaben?.()
  const [indexers, checks, found] = await Promise.all([
    deps.indexersRepo.list(),
    deps.indexerChecksRepo?.listSince(now - WEEK_MS) ?? Promise.resolve([]),
    deps.requestsRepo.countFulfilledByIndexerSince(now - WEEK_MS),
  ])
  return indexers.map((indexer) => {
    const own = checks.filter((check) => check.indexerId === indexer.id)
    const probes = own.filter((check) => check.kind === 'probe' && check.checkedAt >= now - HISTORY_MS)
    const searches = own.filter((check) => check.kind === 'search' && check.ok)
    const healthy = probes.filter((check) => check.ok)
    let failingSince: number | null = null
    for (let index = probes.length - 1; index >= 0 && !probes[index]?.ok; index -= 1) {
      failingSince = probes[index]?.checkedAt ?? failingSince
    }
    return {
      indexerId: indexer.id,
      checks: probes.map((check) => ({
        checkedAt: new Date(check.checkedAt).toISOString(),
        ok: check.ok,
        latencyMs: check.latencyMs,
        message: check.message,
      })),
      averageLatencyMs: healthy.length
        ? Math.round(healthy.reduce((sum, check) => sum + check.latencyMs, 0) / healthy.length)
        : null,
      failingSince: failingSince === null ? null : new Date(failingSince).toISOString(),
      requestsFoundThisWeek: found[indexer.id] ?? 0,
      averageResults: searches.length
        ? Math.round((searches.reduce((sum, check) => sum + (check.resultCount ?? 0), 0) / searches.length) * 10) / 10
        : null,
    }
  })
}

export interface FulfilmentSearchOutcome<T> {
  /** The first acceptable choice, from the first indexer (by priority) that had one. */
  choice: T | null
  indexerId: string | null
  /** Every release found across the indexers searched. */
  releases: IndexerSearchItem[]
  /** Whether at least one indexer answered. */
  answered: boolean
}

/**
 * Searches the enabled indexers meant for `mediaKind`, in priority order, and stops at the
 * first whose releases yield a choice. Every search is recorded for the indexer's stats.
 */
export async function searchIndexersInPriority<T>(
  deps: Deps,
  mediaKind: IndexerMediaKind,
  inputs: IndexerSearchInput[],
  choose: (releases: IndexerSearchItem[]) => T | null,
): Promise<FulfilmentSearchOutcome<T>> {
  await deps.indexersRepo.ensureBuiltinKnaben?.()
  const rows = (await deps.indexersRepo.listEnabled()).filter((row) => row.mediaKinds.includes(mediaKind))
  if (rows.length === 0) throw new IndexerNotConfiguredError()
  const releases: IndexerSearchItem[] = []
  let answered = false
  let lastError: unknown = null
  for (const row of rows) {
    const found: IndexerSearchItem[] = []
    for (const input of inputs) {
      const started = Date.now()
      try {
        const items = await deps.indexerGateways[row.kind].search(row.config, input)
        answered = true
        found.push(...items)
        await deps.indexerChecksRepo?.add({
          indexerId: row.id,
          kind: 'search',
          checkedAt: Date.now(),
          ok: true,
          latencyMs: Date.now() - started,
          resultCount: items.length,
        })
      } catch (error) {
        lastError = error
        await deps.indexerChecksRepo?.add({
          indexerId: row.id,
          kind: 'search',
          checkedAt: Date.now(),
          ok: false,
          latencyMs: Date.now() - started,
          message: error instanceof Error ? error.message : 'Indexer search failed.',
        })
      }
      if (found.length > 0 && choose(found) !== null) break
    }
    releases.push(...found)
    const choice = choose(found)
    if (choice !== null) return { choice, indexerId: row.id, releases, answered }
  }
  if (!answered) {
    throw new IndexerSearchError(lastError instanceof Error ? lastError.message : 'Indexer search failed.', {
      cause: lastError,
    })
  }
  return { choice: null, indexerId: null, releases, answered }
}

async function probeAndRecord(
  deps: Deps,
  indexer: IndexerRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  const started = Date.now()
  const result = await probeIndexer(deps, indexer)
  await deps.indexerChecksRepo?.add({
    indexerId: indexer.id,
    kind: 'probe',
    checkedAt: Date.now(),
    ok: result.status === 'online',
    latencyMs: Date.now() - started,
    message: result.status === 'online' ? null : result.message,
  })
  return result
}

async function probeIndexer(
  deps: Deps,
  indexer: IndexerRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  try {
    await deps.indexerGateways[indexer.kind].probe(indexer.config)
    return { status: 'online', message: 'Connection check succeeded.' }
  } catch (error) {
    return {
      status: 'offline',
      message: error instanceof Error ? error.message : 'Connection check failed.',
    }
  }
}
