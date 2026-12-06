import type { createDb } from '@server/db/client'
import { connectorPlaylists, connectors } from '@server/db/schema'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { ConnectorPlaylistRecord, ConnectorPlaylistsRepo } from '@server/usecases/ports'
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const live = isNull(connectorPlaylists.deletedAt)

/** The playlists of members' music connectors, and which of them each member syncs. */
export function createConnectorPlaylistsRepo(db: Db): ConnectorPlaylistsRepo {
  const select = () =>
    db
      .select({ playlist: connectorPlaylists, userId: connectors.userId, provider: connectors.kind })
      .from(connectorPlaylists)
      .innerJoin(connectors, eq(connectors.id, connectorPlaylists.connectorId))

  const get = async (id: string) => {
    const [row] = await select()
      .where(and(eq(connectorPlaylists.id, id), live))
      .limit(1)
    return row ? toRecord(row) : null
  }

  const set = async (id: string, patch: Partial<typeof connectorPlaylists.$inferInsert>) => {
    await db
      .update(connectorPlaylists)
      .set(patch)
      .where(and(eq(connectorPlaylists.id, id), live))
  }

  return {
    async listForConnector(connectorId) {
      const rows = await select()
        .where(and(eq(connectorPlaylists.connectorId, connectorId), live))
        .orderBy(asc(connectorPlaylists.createdAt), asc(connectorPlaylists.id))
      return rows.map(toRecord)
    },

    get,

    async listChosen(userId) {
      const rows = await select().where(and(eq(connectors.userId, userId), isNotNull(connectorPlaylists.listId), live))
      return rows.map(toRecord)
    },

    async findByList(listId) {
      const [row] = await select()
        .where(and(eq(connectorPlaylists.listId, listId), live))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async upsert(connectorId, input, now) {
      const values = {
        title: input.title,
        details: {
          description: input.description,
          coverUrl: input.coverUrl,
          ownerName: input.ownerName,
          trackCount: input.trackCount,
          remoteUpdatedAt: input.remoteUpdatedAt,
        },
        updatedAt: now,
      }
      const [updated] = await db
        .update(connectorPlaylists)
        .set(values)
        .where(
          and(
            eq(connectorPlaylists.connectorId, connectorId),
            eq(connectorPlaylists.externalId, input.externalId),
            live,
          ),
        )
        .returning({ id: connectorPlaylists.id })
      const id = updated?.id ?? generateUuidV7(now)
      if (!updated) {
        await db
          .insert(connectorPlaylists)
          .values({ id, connectorId, externalId: input.externalId, ...values, createdAt: now })
      }
      return (await get(id)) as ConnectorPlaylistRecord
    },

    async setList(id, listId, now) {
      await set(id, { listId, updatedAt: now })
    },

    async markSynced(id, now) {
      await set(id, { syncedAt: now, updatedAt: now })
    },

    async setRequestingSongs(id, enabled, now) {
      await set(id, { isRequestingSongs: enabled, updatedAt: now })
      return get(id)
    },

    async markRequestsChecked(id, now) {
      await set(id, { requestsCheckedAt: now })
    },

    async listRequestingSongs() {
      const rows = await select().where(
        and(eq(connectorPlaylists.isRequestingSongs, true), isNotNull(connectorPlaylists.listId), live),
      )
      return rows.map(toRecord)
    },

    async removeMissing(connectorId, externalIds, now) {
      const listed = new Set(externalIds)
      const rows = await select().where(and(eq(connectorPlaylists.connectorId, connectorId), live))
      const removed = rows.map(toRecord).filter((playlist) => !listed.has(playlist.externalId))
      for (const playlist of removed) await set(playlist.id, { deletedAt: now, updatedAt: now })
      return removed
    },
  }
}

function toRecord({
  playlist,
  userId,
  provider,
}: {
  playlist: typeof connectorPlaylists.$inferSelect
  userId: string
  provider: string
}): ConnectorPlaylistRecord {
  return {
    id: playlist.id,
    connectorId: playlist.connectorId,
    userId,
    provider,
    externalId: playlist.externalId,
    title: playlist.title,
    description: playlist.details.description,
    coverUrl: playlist.details.coverUrl,
    ownerName: playlist.details.ownerName,
    trackCount: playlist.details.trackCount,
    remoteUpdatedAt: playlist.details.remoteUpdatedAt,
    listId: playlist.listId,
    isRequestingSongs: playlist.isRequestingSongs,
    requestsCheckedAt: playlist.requestsCheckedAt,
    syncedAt: playlist.syncedAt,
    createdAt: playlist.createdAt,
    updatedAt: playlist.updatedAt,
  }
}
