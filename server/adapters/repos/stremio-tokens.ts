import type { createDb } from '@server/db/client'
import { type StremioTokenRow, stremioTokens, user } from '@server/db/schema'
import type { StremioTokenRecord, StremioTokensRepo } from '@server/usecases/ports'
import { and, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createStremioTokensRepo(db: Db): StremioTokensRepo {
  return {
    async get(userId) {
      const rows = await db.select().from(stremioTokens).where(eq(stremioTokens.userId, userId)).limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getByHash(tokenHash) {
      // A disabled or removed user's addon stops working.
      const rows = await db
        .select({ token: stremioTokens })
        .from(stremioTokens)
        .innerJoin(user, eq(user.id, stremioTokens.userId))
        .where(and(eq(stremioTokens.tokenHash, tokenHash), eq(user.disabled, false)))
        .limit(1)
      return rows[0] ? toRecord(rows[0].token) : null
    },

    async put(record) {
      await db
        .insert(stremioTokens)
        .values(record)
        .onConflictDoUpdate({
          target: stremioTokens.userId,
          set: { tokenId: record.tokenId, tokenHash: record.tokenHash, createdAt: record.createdAt },
        })
    },

    async ensure(record) {
      await db.insert(stremioTokens).values(record).onConflictDoNothing({ target: stremioTokens.userId })
      const rows = await db.select().from(stremioTokens).where(eq(stremioTokens.userId, record.userId)).limit(1)
      return rows[0] ? toRecord(rows[0]) : record
    },
  }
}

function toRecord(row: StremioTokenRow): StremioTokenRecord {
  return { userId: row.userId, tokenId: row.tokenId, tokenHash: row.tokenHash, createdAt: row.createdAt }
}
