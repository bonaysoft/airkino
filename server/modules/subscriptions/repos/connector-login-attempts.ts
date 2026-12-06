import type { createDb } from '@server/db/client'
import { connectorLoginAttempts } from '@server/db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import type { ConnectorLoginAttemptRecord, ConnectorLoginAttemptsRepo } from '../ports'

type Db = ReturnType<typeof createDb>
type Row = typeof connectorLoginAttempts.$inferSelect

export function createConnectorLoginAttemptsRepo(db: Db): ConnectorLoginAttemptsRepo {
  return {
    async create(record) {
      const { challenge, responseSubmittedAt, expiresAt, createdAt, updatedAt, ...values } = record
      await db.insert(connectorLoginAttempts).values({
        ...values,
        challengeJson: challenge ? JSON.stringify(challenge) : null,
        responseSubmittedAt: toMs(responseSubmittedAt ?? null),
        expiresAt: Date.parse(expiresAt),
        createdAt: Date.parse(createdAt),
        updatedAt: Date.parse(updatedAt),
      })
    },

    async get(userId, id) {
      const rows = await db
        .select()
        .from(connectorLoginAttempts)
        .where(
          and(
            eq(connectorLoginAttempts.userId, userId),
            eq(connectorLoginAttempts.id, id),
            isNull(connectorLoginAttempts.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async update(userId, id, patch) {
      const { challenge, responseSubmittedAt, expiresAt, updatedAt, ...values } = patch
      const rows = await db
        .update(connectorLoginAttempts)
        .set({
          ...values,
          ...(challenge === undefined ? {} : { challengeJson: challenge ? JSON.stringify(challenge) : null }),
          ...(responseSubmittedAt === undefined ? {} : { responseSubmittedAt: toMs(responseSubmittedAt) }),
          ...(expiresAt === undefined ? {} : { expiresAt: Date.parse(expiresAt) }),
          updatedAt: updatedAt === undefined ? Date.now() : Date.parse(updatedAt),
        })
        .where(
          and(
            eq(connectorLoginAttempts.userId, userId),
            eq(connectorLoginAttempts.id, id),
            isNull(connectorLoginAttempts.deletedAt),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },
  }
}

function toMs(value: string | null): number | null {
  return value === null ? null : Date.parse(value)
}

function toIso(value: number): string
function toIso(value: number | null): string | null
function toIso(value: number | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function toRecord(row: Row): ConnectorLoginAttemptRecord {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    purpose: row.purpose,
    method: row.method,
    stateEncrypted: row.stateEncrypted,
    challenge: row.challengeJson ? JSON.parse(row.challengeJson) : null,
    responseHash: row.responseHash,
    responseSubmittedAt: toIso(row.responseSubmittedAt),
    status: row.status,
    expiresAt: toIso(row.expiresAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}
