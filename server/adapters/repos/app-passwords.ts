import type { createDb } from '@server/db/client'
import { appPasswordSessions, appPasswords, user } from '@server/db/schema'
import type { AppPasswordRecord, AppPasswordsRepo, MediaServerUser } from '@server/usecases/ports'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const passwordColumns = {
  id: appPasswords.id,
  userId: appPasswords.userId,
  name: appPasswords.name,
  lastUsedAt: appPasswords.lastUsedAt,
  createdAt: appPasswords.createdAt,
  updatedAt: appPasswords.updatedAt,
}

const userColumns = { id: user.id, name: user.name, role: user.role }

export function createAppPasswordsRepo(db: Db): AppPasswordsRepo {
  return {
    async create(record, secretHash) {
      await db.insert(appPasswords).values({ ...record, secretHash })
    },

    async listForUser(userId) {
      return db
        .select(passwordColumns)
        .from(appPasswords)
        .where(and(eq(appPasswords.userId, userId), isNull(appPasswords.deletedAt)))
        .orderBy(desc(appPasswords.createdAt), asc(appPasswords.id))
    },

    async delete(userId, id, now) {
      const rows = await db
        .update(appPasswords)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(appPasswords.id, id), eq(appPasswords.userId, userId), isNull(appPasswords.deletedAt)))
        .returning({ id: appPasswords.id })
      return rows.length === 1
    },

    async findBySecret(secretHash) {
      const [row] = await db
        .select({ password: passwordColumns, user: userColumns })
        .from(appPasswords)
        .innerJoin(user, eq(user.id, appPasswords.userId))
        .where(and(eq(appPasswords.secretHash, secretHash), isNull(appPasswords.deletedAt), eq(user.disabled, false)))
        .limit(1)
      return row ? { password: row.password, user: toUser(row.user) } : null
    },

    async createSession(input) {
      await db.batch([
        db.insert(appPasswordSessions).values({
          id: input.id,
          appPasswordId: input.appPasswordId,
          tokenHash: input.tokenHash,
          clientJson: JSON.stringify(input.client),
          createdAt: input.now,
          updatedAt: input.now,
        }),
        db
          .update(appPasswords)
          .set({ lastUsedAt: input.now, updatedAt: input.now })
          .where(eq(appPasswords.id, input.appPasswordId)),
      ])
    },

    async findSessionUser(tokenHash) {
      const [row] = await db
        .select(userColumns)
        .from(appPasswordSessions)
        .innerJoin(appPasswords, eq(appPasswords.id, appPasswordSessions.appPasswordId))
        .innerJoin(user, eq(user.id, appPasswords.userId))
        .where(
          and(
            eq(appPasswordSessions.tokenHash, tokenHash),
            isNull(appPasswordSessions.revokedAt),
            isNull(appPasswordSessions.deletedAt),
            isNull(appPasswords.deletedAt),
            eq(user.disabled, false),
          ),
        )
        .limit(1)
      return row ? toUser(row) : null
    },

    async revokeSession(tokenHash, now) {
      await db
        .update(appPasswordSessions)
        .set({ revokedAt: now, updatedAt: now })
        .where(and(eq(appPasswordSessions.tokenHash, tokenHash), isNull(appPasswordSessions.deletedAt)))
    },

    async getUser(userId) {
      const [row] = await db
        .select(userColumns)
        .from(user)
        .where(and(eq(user.id, userId), eq(user.disabled, false)))
        .limit(1)
      return row ? toUser(row) : null
    },

    async listUsers() {
      const rows = await db.select(userColumns).from(user).where(eq(user.disabled, false)).orderBy(asc(user.name))
      return rows.map(toUser)
    },
  }
}

function toUser(row: { id: string; name: string; role: string | null }): MediaServerUser {
  return { id: row.id, name: row.name, role: row.role === 'admin' ? 'admin' : 'user' }
}

export type { AppPasswordRecord }
