import type { createDb } from '@server/db/client'
import { type MediaSource, mediaSources } from '@server/db/schema'
import type { ConnectorHealthPatch, MediaSourceRecord, MediaSourcesRepo } from '@server/usecases/ports'
import type { MediaSourceInput } from '@shared/types'
import { and, eq, isNull, lt, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createMediaSourcesRepo(db: Db): MediaSourcesRepo {
  return {
    async list() {
      const rows = await db.select().from(mediaSources).orderBy(mediaSources.createdAt)
      return rows.map(toRecord)
    },

    async get(id) {
      const rows = await db.select().from(mediaSources).where(eq(mediaSources.id, id)).limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async findEnabled(kind) {
      const rows = await db
        .select()
        .from(mediaSources)
        .where(and(eq(mediaSources.enabled, true), eq(mediaSources.kind, kind)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async create(input: MediaSourceInput) {
      const now = new Date().toISOString()
      const row: MediaSource = {
        id: crypto.randomUUID(),
        description: input.description || null,
        kind: input.kind,
        credentialsJson: JSON.stringify(input.credentials),
        optionsJson: encodeOptions(input),
        enabled: input.enabled,
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        createdAt: now,
        updatedAt: now,
      }

      await db.insert(mediaSources).values(row)
      return toRecord(row)
    },

    async update(id, input: MediaSourceInput, expectedUpdatedAt) {
      const updatedAt = nextUpdatedAt(expectedUpdatedAt)
      const rows = await db
        .update(mediaSources)
        .set({
          description: input.description || null,
          kind: input.kind,
          credentialsJson: JSON.stringify(input.credentials),
          optionsJson: encodeOptions(input),
          enabled: input.enabled,
          updatedAt,
        })
        .where(and(eq(mediaSources.id, id), eq(mediaSources.updatedAt, expectedUpdatedAt)))
        .returning()

      return rows[0] ? toRecord(rows[0]) : null
    },

    async delete(id, expectedUpdatedAt) {
      const rows = await db
        .delete(mediaSources)
        .where(and(eq(mediaSources.id, id), eq(mediaSources.updatedAt, expectedUpdatedAt)))
        .returning({ id: mediaSources.id })
      return rows.length > 0
    },

    async setHealth(id, health: ConnectorHealthPatch) {
      const rows = await db
        .update(mediaSources)
        .set({
          healthStatus: health.status,
          healthMessage: health.message,
          healthCheckedAt: health.checkedAt,
        })
        .where(
          and(
            eq(mediaSources.id, id),
            or(isNull(mediaSources.healthCheckedAt), lt(mediaSources.healthCheckedAt, health.checkedAt)),
          ),
        )
        .returning()
      if (rows[0]) return toRecord(rows[0])
      const current = await db.select().from(mediaSources).where(eq(mediaSources.id, id)).limit(1)
      return current[0] ? toRecord(current[0]) : null
    },
  }
}

// Preserve rollback compatibility until all Workers use connection.
function encodeOptions(input: MediaSourceInput): string {
  const connection = input.connection
  const mode = connection === 'proxy' ? 'managed' : 'custom'
  return JSON.stringify(connection ? { ...input.options, mode } : input.options)
}

function nextUpdatedAt(expectedUpdatedAt: string) {
  return new Date(Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)).toISOString()
}

function toRecord(row: MediaSource): MediaSourceRecord {
  return {
    id: row.id,
    description: row.description,
    kind: row.kind,
    credentials: JSON.parse(row.credentialsJson) as Record<string, string>,
    options: JSON.parse(row.optionsJson) as Record<string, string>,
    enabled: row.enabled,
    healthStatus: row.healthStatus,
    healthMessage: row.healthMessage,
    healthCheckedAt: row.healthCheckedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
