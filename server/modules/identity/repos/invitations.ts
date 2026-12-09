import type { createDb } from '@server/db/client'
import { userInvitations } from '@server/db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import type { UserInvitationRecord, UserInvitationsRepo } from '../ports'

type Db = ReturnType<typeof createDb>

const live = () =>
  and(isNull(userInvitations.deletedAt), isNull(userInvitations.acceptedAt), isNull(userInvitations.revokedAt))

export function createUserInvitationsRepo(db: Db): UserInvitationsRepo {
  const select = () =>
    db
      .select({
        id: userInvitations.id,
        userId: userInvitations.userId,
        expiresAt: userInvitations.expiresAt,
        createdAt: userInvitations.createdAt,
      })
      .from(userInvitations)

  return {
    async create(input, now) {
      await db.insert(userInvitations).values({
        id: input.id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: new Date(input.expiresAt),
        createdAt: new Date(now),
        updatedAt: new Date(now),
      })
    },

    async get(id) {
      const rows = await select()
        .where(and(eq(userInvitations.id, id), live()))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async findLiveForUser(userId) {
      const rows = await select()
        .where(and(eq(userInvitations.userId, userId), live()))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async findLiveByTokenHash(tokenHash) {
      const rows = await select()
        .where(and(eq(userInvitations.tokenHash, tokenHash), live()))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async accept(id, now) {
      return close(id, { acceptedAt: new Date(now), updatedAt: new Date(now) })
    },

    async revoke(id, now) {
      return close(id, { revokedAt: new Date(now), updatedAt: new Date(now) })
    },
  }

  async function close(id: string, values: { acceptedAt?: Date; revokedAt?: Date; updatedAt: Date }): Promise<boolean> {
    const rows = await db
      .update(userInvitations)
      .set(values)
      .where(and(eq(userInvitations.id, id), live()))
      .returning({
        id: userInvitations.id,
      })
    return rows.length === 1
  }
}

function toRecord(row: { id: string; userId: string; expiresAt: Date; createdAt: Date }): UserInvitationRecord {
  return {
    id: row.id,
    userId: row.userId,
    expiresAt: row.expiresAt.getTime(),
    createdAt: row.createdAt.getTime(),
  }
}
