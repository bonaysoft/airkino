import type { createDb } from '@server/db/client'
import { connectors } from '@server/db/schema'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import type { ConnectorSyncResult } from '@shared/types/subscriptions'
import { and, eq, isNull } from 'drizzle-orm'
import type { ConnectorRecord, ConnectorsRepo } from '../ports'

type Db = ReturnType<typeof createDb>

const live = isNull(connectors.deletedAt)

export function createConnectorsRepo(db: Db): ConnectorsRepo {
  async function findByKind(userId: string, kind: ConnectorRecord['kind']): Promise<ConnectorRecord | null> {
    const rows = await db
      .select()
      .from(connectors)
      .where(and(eq(connectors.userId, userId), eq(connectors.kind, kind), live))
      .limit(1)
    return rows[0] ? toRecord(rows[0]) : null
  }

  return {
    async list(userId) {
      return (
        await db
          .select()
          .from(connectors)
          .where(and(eq(connectors.userId, userId), live))
      ).map(toRecord)
    },

    async get(userId, id) {
      const rows = await db
        .select()
        .from(connectors)
        .where(and(eq(connectors.userId, userId), eq(connectors.id, id), live))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async findByKind(userId, kind) {
      return findByKind(userId, kind)
    },

    async listEnabled() {
      return (
        await db
          .select()
          .from(connectors)
          .where(and(eq(connectors.isEnabled, true), live))
      ).map(toRecord)
    },

    async save(userId, kind, input) {
      const now = Date.now()
      const existing = await findByKind(userId, kind)
      if (existing) {
        const rows = await db
          .update(connectors)
          .set({
            externalAccountId: input.externalAccountId,
            displayName: input.displayName,
            avatarUrl: input.avatarUrl,
            settingsJson: JSON.stringify(input.settings),
            credentialsEncrypted: input.credentialsEncrypted,
            status: input.status,
            isEnabled: input.enabled,
            lastError: null,
            updatedAt: now,
          })
          .where(eq(connectors.id, existing.id))
          .returning()
        return toRecord(rows[0])
      }

      const [row] = await db
        .insert(connectors)
        .values({
          id: generateUuidV7(now),
          userId,
          kind,
          externalAccountId: input.externalAccountId,
          displayName: input.displayName,
          avatarUrl: input.avatarUrl,
          settingsJson: JSON.stringify(input.settings),
          credentialsEncrypted: input.credentialsEncrypted,
          status: input.status,
          isEnabled: input.enabled,
          playlists: [],
          createdAt: now,
          updatedAt: now,
        })
        .returning()
      return toRecord(row)
    },

    async updateState(userId, id, input, expectedUpdatedAt) {
      const { settings, enabled, ...values } = input
      const expected = expectedUpdatedAt ? Date.parse(expectedUpdatedAt) : null
      const rows = await db
        .update(connectors)
        .set({
          ...values,
          ...(enabled === undefined ? {} : { isEnabled: enabled }),
          ...(settings ? { settingsJson: JSON.stringify(settings) } : {}),
          // A change that names a revision moves it on, however close the clock.
          updatedAt: expected === null ? Date.now() : Math.max(Date.now(), expected + 1),
        })
        .where(
          and(
            eq(connectors.userId, userId),
            eq(connectors.id, id),
            live,
            ...(expected === null ? [] : [eq(connectors.updatedAt, expected)]),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async delete(userId, id, expectedUpdatedAt) {
      const now = Date.now()
      const rows = await db
        .update(connectors)
        .set({ updatedAt: now, deletedAt: now })
        .where(
          and(
            eq(connectors.userId, userId),
            eq(connectors.id, id),
            eq(connectors.updatedAt, Date.parse(expectedUpdatedAt)),
            live,
          ),
        )
        .returning({ id: connectors.id })
      return rows.length > 0
    },

    async markSynced(id, result, error) {
      const now = Date.now()
      await db
        .update(connectors)
        .set({
          ...(result
            ? { lastSyncedAt: now, lastResultJson: JSON.stringify(result), status: 'connected' as const }
            : { status: 'error' as const }),
          lastError: error,
          updatedAt: now,
        })
        .where(eq(connectors.id, id))
    },

    async updateCredentials(id, credentialsEncrypted) {
      await db.update(connectors).set({ credentialsEncrypted }).where(eq(connectors.id, id))
    },

    async setPlaylists(id, playlists) {
      await db
        .update(connectors)
        .set({ playlists: [...playlists] })
        .where(eq(connectors.id, id))
    },
  }
}

function toIso(value: number): string
function toIso(value: number | null): string | null
function toIso(value: number | null): string | null {
  return value === null ? null : new Date(value).toISOString()
}

function toRecord(row: typeof connectors.$inferSelect): ConnectorRecord {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    externalAccountId: row.externalAccountId,
    displayName: row.displayName || row.externalAccountId,
    avatarUrl: row.avatarUrl,
    settings: JSON.parse(row.settingsJson) as Record<string, string>,
    credentialsEncrypted: row.credentialsEncrypted,
    status: row.status,
    enabled: row.isEnabled,
    lastSyncedAt: toIso(row.lastSyncedAt),
    lastError: row.lastError,
    lastResult: row.lastResultJson ? (JSON.parse(row.lastResultJson) as ConnectorSyncResult) : null,
    playlists: row.playlists,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  }
}
