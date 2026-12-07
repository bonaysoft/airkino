import type { createDb } from '@server/db/client'
import { appPasswordSessions, appPasswords, user } from '@server/db/schema'
import type { AppPasswordKind } from '@shared/types/identity'
import { and, asc, count, desc, eq, isNull } from 'drizzle-orm'
import type { AppPasswordsRepo, AppTokenRecord, MediaServerUser } from '../ports'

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

const tokenColumns = {
  id: appPasswords.id,
  userId: appPasswords.userId,
  secretHash: appPasswords.secretHash,
  createdAt: appPasswords.createdAt,
}

const TOKEN_NAMES: Record<AppPasswordKind, string> = { jellyfin: 'Jellyfin', stremio: 'Stremio' }

export function createAppPasswordsRepo(db: Db): AppPasswordsRepo {
  const liveToken = (kind: AppPasswordKind, userId: string) =>
    and(eq(appPasswords.kind, kind), eq(appPasswords.userId, userId), isNull(appPasswords.deletedAt))
  const tokenRow = (kind: AppPasswordKind, record: AppTokenRecord) => ({
    ...record,
    kind,
    name: TOKEN_NAMES[kind],
    updatedAt: record.createdAt,
  })
  const getToken = async (kind: AppPasswordKind, userId: string): Promise<AppTokenRecord | null> => {
    const [row] = await db.select(tokenColumns).from(appPasswords).where(liveToken(kind, userId)).limit(1)
    return row ?? null
  }

  return {
    async create(record, secretHash) {
      await db.insert(appPasswords).values({ ...record, kind: 'jellyfin', secretHash })
    },

    async listForUser(userId, window) {
      const owned = and(
        eq(appPasswords.kind, 'jellyfin'),
        eq(appPasswords.userId, userId),
        isNull(appPasswords.deletedAt),
      )
      const [items, [counted]] = await Promise.all([
        db
          .select(passwordColumns)
          .from(appPasswords)
          .where(owned)
          .orderBy(desc(appPasswords.createdAt), asc(appPasswords.id))
          .limit(window.limit)
          .offset(window.offset),
        db.select({ value: count() }).from(appPasswords).where(owned),
      ])
      return { items, total: counted?.value ?? 0 }
    },

    async getForUser(userId, id) {
      const [row] = await db
        .select(passwordColumns)
        .from(appPasswords)
        .where(
          and(
            eq(appPasswords.id, id),
            eq(appPasswords.kind, 'jellyfin'),
            eq(appPasswords.userId, userId),
            isNull(appPasswords.deletedAt),
          ),
        )
        .limit(1)
      return row ?? null
    },

    async delete(userId, id, now) {
      const rows = await db
        .update(appPasswords)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(appPasswords.id, id),
            eq(appPasswords.kind, 'jellyfin'),
            eq(appPasswords.userId, userId),
            isNull(appPasswords.deletedAt),
          ),
        )
        .returning({ id: appPasswords.id })
      return rows.length === 1
    },

    async findBySecret(secretHash) {
      const [row] = await db
        .select({ password: passwordColumns, user: userColumns })
        .from(appPasswords)
        .innerJoin(user, eq(user.id, appPasswords.userId))
        .where(
          and(
            eq(appPasswords.secretHash, secretHash),
            eq(appPasswords.kind, 'jellyfin'),
            isNull(appPasswords.deletedAt),
            eq(user.disabled, false),
          ),
        )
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

    getToken,

    async ensureToken(kind, record) {
      await db.insert(appPasswords).values(tokenRow(kind, record)).onConflictDoNothing()
      return (await getToken(kind, record.userId)) ?? record
    },

    async replaceToken(kind, record) {
      await db.batch([
        db
          .update(appPasswords)
          .set({ deletedAt: record.createdAt, updatedAt: record.createdAt })
          .where(liveToken(kind, record.userId)),
        db.insert(appPasswords).values(tokenRow(kind, record)),
      ])
    },

    async rehashToken(id, secretHash, now) {
      await db.update(appPasswords).set({ secretHash, updatedAt: now }).where(eq(appPasswords.id, id))
    },

    async findTokenUser(kind, secretHash) {
      const [row] = await db
        .select({ userId: appPasswords.userId })
        .from(appPasswords)
        .innerJoin(user, eq(user.id, appPasswords.userId))
        .where(
          and(
            eq(appPasswords.secretHash, secretHash),
            eq(appPasswords.kind, kind),
            isNull(appPasswords.deletedAt),
            eq(user.disabled, false),
          ),
        )
        .limit(1)
      return row?.userId ?? null
    },
  }
}

function toUser(row: { id: string; name: string; role: string | null }): MediaServerUser {
  return { id: row.id, name: row.name, role: row.role === 'admin' ? 'admin' : 'user' }
}
