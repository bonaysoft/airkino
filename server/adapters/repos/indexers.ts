import type { createDb } from '@server/db/client'
import { type Indexer, indexerPreferences, indexers } from '@server/db/schema'
import type { ConnectorHealthPatch, IndexerRecord, IndexersRepo } from '@server/usecases/ports'
import {
  BUILTIN_KNABEN_INDEXER_ID,
  DEFAULT_KNABEN_ENDPOINT,
  INDEXER_MEDIA_KINDS,
  type IndexerInput,
  type IndexerMediaKind,
} from '@shared/types'
import { and, eq, isNull, lt, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const ALL_KINDS = JSON.stringify(INDEXER_MEDIA_KINDS)

export function createIndexersRepo(db: Db): IndexersRepo {
  const selectIndexers = () =>
    db
      .select({ indexer: indexers, preferences: indexerPreferences })
      .from(indexers)
      .leftJoin(indexerPreferences, eq(indexerPreferences.indexerId, indexers.id))

  async function get(id: string): Promise<IndexerRecord | null> {
    const rows = await selectIndexers().where(eq(indexers.id, id)).limit(1)
    return rows[0] ? toRecord(rows[0].indexer, rows[0].preferences) : null
  }

  async function preferencesOf(id: string) {
    const rows = await db.select().from(indexerPreferences).where(eq(indexerPreferences.indexerId, id)).limit(1)
    return rows[0] ?? null
  }

  return {
    async ensureBuiltinKnaben() {
      const now = new Date().toISOString()
      await db
        .insert(indexers)
        .values({
          id: BUILTIN_KNABEN_INDEXER_ID,
          description: 'Built-in Knaben public torrent search',
          kind: 'knaben',
          endpoint: DEFAULT_KNABEN_ENDPOINT,
          credentialsJson: '{}',
          optionsJson: '{}',
          // Opt-in: an administrator enables it in System > Indexers.
          enabled: false,
          healthStatus: 'unknown',
          healthMessage: null,
          healthCheckedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: indexers.id })
    },

    async list() {
      return sorted((await selectIndexers()).map(({ indexer, preferences }) => toRecord(indexer, preferences)))
    },

    get,

    async listEnabled() {
      const rows = await selectIndexers().where(eq(indexers.enabled, true))
      return sorted(rows.map(({ indexer, preferences }) => toRecord(indexer, preferences)))
    },

    async create(input: IndexerInput) {
      const now = new Date().toISOString()
      const row: Indexer = {
        id: crypto.randomUUID(),
        description: input.description || null,
        kind: input.kind,
        endpoint: input.endpoint,
        credentialsJson: JSON.stringify(input.credentials),
        optionsJson: JSON.stringify(input.options),
        enabled: input.enabled,
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        createdAt: now,
        updatedAt: now,
      }

      const preferences = {
        indexerId: row.id,
        priority: input.priority ?? 1,
        mediaKindsJson: JSON.stringify(input.mediaKinds ?? INDEXER_MEDIA_KINDS),
      }
      await db.batch([db.insert(indexers).values(row), db.insert(indexerPreferences).values(preferences)])
      return toRecord(row, preferences)
    },

    async update(id, input: IndexerInput, expectedUpdatedAt) {
      const updatedAt = nextUpdatedAt(expectedUpdatedAt)
      const rows = await db
        .update(indexers)
        .set({
          description: input.description || null,
          kind: input.kind,
          endpoint: input.endpoint,
          credentialsJson: JSON.stringify(input.credentials),
          optionsJson: JSON.stringify(input.options),
          enabled: input.enabled,
          updatedAt,
        })
        .where(and(eq(indexers.id, id), eq(indexers.updatedAt, expectedUpdatedAt)))
        .returning()
      if (!rows[0]) return null
      if (input.priority !== undefined || input.mediaKinds !== undefined) {
        const current = await preferencesOf(id)
        const next = {
          indexerId: id,
          priority: input.priority ?? current?.priority ?? 1,
          mediaKindsJson: input.mediaKinds ? JSON.stringify(input.mediaKinds) : (current?.mediaKindsJson ?? ALL_KINDS),
        }
        await db
          .insert(indexerPreferences)
          .values(next)
          .onConflictDoUpdate({
            target: indexerPreferences.indexerId,
            set: { priority: next.priority, mediaKindsJson: next.mediaKindsJson },
          })
      }
      return get(id)
    },

    async delete(id, expectedUpdatedAt) {
      const rows = await db
        .delete(indexers)
        .where(and(eq(indexers.id, id), eq(indexers.updatedAt, expectedUpdatedAt)))
        .returning({ id: indexers.id })
      return rows.length > 0
    },

    async setHealth(id, health: ConnectorHealthPatch) {
      await db
        .update(indexers)
        .set({
          healthStatus: health.status,
          healthMessage: health.message,
          healthCheckedAt: health.checkedAt,
        })
        .where(
          and(
            eq(indexers.id, id),
            or(isNull(indexers.healthCheckedAt), lt(indexers.healthCheckedAt, health.checkedAt)),
          ),
        )
      return get(id)
    },
  }
}

function nextUpdatedAt(expectedUpdatedAt: string) {
  return new Date(Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)).toISOString()
}

/** Searched first by priority, then by age. */
function sorted(records: IndexerRecord[]): IndexerRecord[] {
  return records.sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt))
}

function toRecord(
  row: Indexer,
  preferences: { priority: number; mediaKindsJson: string } | null = null,
): IndexerRecord {
  return {
    id: row.id,
    description: row.description,
    kind: row.kind,
    config: {
      endpoint: row.endpoint,
      credentials: JSON.parse(row.credentialsJson) as Record<string, string>,
      options: JSON.parse(row.optionsJson) as Record<string, string>,
    },
    enabled: row.enabled,
    healthStatus: row.healthStatus,
    healthMessage: row.healthMessage,
    healthCheckedAt: row.healthCheckedAt,
    priority: preferences?.priority ?? 1,
    mediaKinds: parseMediaKinds(preferences?.mediaKindsJson ?? ALL_KINDS),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function parseMediaKinds(value: string): IndexerMediaKind[] {
  try {
    const parsed = JSON.parse(value) as unknown
    if (Array.isArray(parsed)) {
      return INDEXER_MEDIA_KINDS.filter((kind) => parsed.includes(kind))
    }
  } catch {
    // A malformed value falls back to every kind.
  }
  return [...INDEXER_MEDIA_KINDS]
}
