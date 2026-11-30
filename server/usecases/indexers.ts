import { patchStringMap } from '@server/domain/connection-patch'
import {
  BUILTIN_KNABEN_INDEXER_ID,
  type ConnectionPatch,
  type IndexerDetails,
  type IndexerHealth,
  type IndexerInput,
  type IndexerSearchItem,
  type IndexerSummary,
} from '@shared/types'
import type { Deps } from './deps'
import { IndexerNotConfiguredError, type IndexerRecord, type IndexerSearchInput, StaleWriteError } from './ports'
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
  const result = await probeIndexer(deps, indexer)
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
