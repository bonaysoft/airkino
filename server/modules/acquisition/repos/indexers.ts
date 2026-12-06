import type { createDb } from '@server/db/client'
import { createFailureStreaks } from '@server/db/failure-streaks'
import { type Indexer, indexers } from '@server/db/schema'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { INDEXER_MEDIA_KINDS, type IndexerInput, type IndexerMediaKind } from '@shared/types/acquisition'
import { and, asc, eq, isNull, lt, or } from 'drizzle-orm'
import type { ConnectorHealthPatch, IndexerRecord, IndexersRepo } from '../ports'

type Db = ReturnType<typeof createDb>

export function createIndexersRepo(db: Db): IndexersRepo {
  /** Live indexers, searched first by priority, then by age. */
  const selectLive = () =>
    db.select().from(indexers).orderBy(asc(indexers.priority), asc(indexers.createdAt), asc(indexers.id))

  async function get(id: string): Promise<IndexerRecord | null> {
    const rows = await db
      .select()
      .from(indexers)
      .where(and(eq(indexers.id, id), live()))
      .limit(1)
    return rows[0] ? toRecord(rows[0]) : null
  }

  return {
    ...createFailureStreaks(db, indexers),
    async list() {
      return (await selectLive().where(live())).map(toRecord)
    },

    get,

    async listEnabled() {
      return (await selectLive().where(and(eq(indexers.isEnabled, true), live()))).map(toRecord)
    },

    async create(input: IndexerInput) {
      const now = Date.now()
      const row: Indexer = {
        id: generateUuidV7(now),
        description: input.description || null,
        kind: input.kind,
        endpoint: input.endpoint,
        credentialsJson: JSON.stringify(input.credentials),
        optionsJson: JSON.stringify(input.options),
        isEnabled: input.enabled,
        priority: input.priority ?? 1,
        mediaKindsJson: JSON.stringify(input.mediaKinds ?? INDEXER_MEDIA_KINDS),
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        failedCheckCount: 0,
        isFailureAlerted: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      await db.insert(indexers).values(row)
      return toRecord(row)
    },

    async update(id, input: IndexerInput, expectedUpdatedAt) {
      const rows = await db
        .update(indexers)
        .set({
          description: input.description || null,
          kind: input.kind,
          endpoint: input.endpoint,
          credentialsJson: JSON.stringify(input.credentials),
          optionsJson: JSON.stringify(input.options),
          isEnabled: input.enabled,
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.mediaKinds !== undefined ? { mediaKindsJson: JSON.stringify(input.mediaKinds) } : {}),
          updatedAt: nextUpdatedAt(expectedUpdatedAt),
        })
        .where(and(eq(indexers.id, id), eq(indexers.updatedAt, Date.parse(expectedUpdatedAt)), live()))
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async delete(id, expectedUpdatedAt) {
      const now = Date.now()
      const rows = await db
        .update(indexers)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(indexers.id, id), eq(indexers.updatedAt, Date.parse(expectedUpdatedAt)), live()))
        .returning({ id: indexers.id })
      return rows.length > 0
    },

    async setHealth(id, health: ConnectorHealthPatch) {
      const checkedAt = Date.parse(health.checkedAt)
      await db
        .update(indexers)
        .set({ healthStatus: health.status, healthMessage: health.message, healthCheckedAt: checkedAt })
        .where(
          and(
            eq(indexers.id, id),
            live(),
            or(isNull(indexers.healthCheckedAt), lt(indexers.healthCheckedAt, checkedAt)),
          ),
        )
      return get(id)
    },
  }
}

function live() {
  return isNull(indexers.deletedAt)
}

/** The next revision: now, or just after the one it replaces when the clock has not moved on. */
function nextUpdatedAt(expectedUpdatedAt: string) {
  return Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)
}

function toRecord(row: Indexer): IndexerRecord {
  return {
    id: row.id,
    description: row.description,
    kind: row.kind,
    config: {
      endpoint: row.endpoint,
      credentials: JSON.parse(row.credentialsJson) as Record<string, string>,
      options: JSON.parse(row.optionsJson) as Record<string, string>,
    },
    enabled: row.isEnabled,
    healthStatus: row.healthStatus,
    healthMessage: row.healthMessage,
    healthCheckedAt: row.healthCheckedAt === null ? null : new Date(row.healthCheckedAt).toISOString(),
    priority: row.priority,
    mediaKinds: parseMediaKinds(row.mediaKindsJson),
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  }
}

function parseMediaKinds(value: string): IndexerMediaKind[] {
  try {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) return INDEXER_MEDIA_KINDS.filter((kind) => parsed.includes(kind))
  } catch {
    // A malformed value falls back to every kind.
  }
  return [...INDEXER_MEDIA_KINDS]
}
