import type { createDb } from '@server/db/client'
import { fulfilmentRules, memberNeverGet, neverGet, requestPolicies } from '@server/db/schema'
import type {
  FulfilmentRulesRepo,
  MemberNeverGetRepo,
  NeverGetRepo,
  RequestPoliciesRepo,
  RequestPolicy,
} from '@server/usecases/ports'
import type { FulfilmentRules } from '@shared/fulfilment-rules'
import { NO_WEEKLY_QUOTAS } from '@shared/types'
import { and, desc, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const RULES_ID = 'default'

export function createFulfilmentRulesRepo(db: Db): FulfilmentRulesRepo {
  return {
    async get() {
      const rows = await db.select().from(fulfilmentRules).where(eq(fulfilmentRules.id, RULES_ID)).limit(1)
      return rows[0] ? (JSON.parse(rows[0].rulesJson) as FulfilmentRules) : null
    },
    async put(rules, now) {
      await db
        .insert(fulfilmentRules)
        .values({ id: RULES_ID, rulesJson: JSON.stringify(rules), updatedAt: now })
        .onConflictDoUpdate({ target: fulfilmentRules.id, set: { rulesJson: JSON.stringify(rules), updatedAt: now } })
    },
  }
}

export function createNeverGetRepo(db: Db): NeverGetRepo {
  return {
    async list() {
      return db.select().from(neverGet).orderBy(desc(neverGet.createdAt))
    },
    async has(mediaKey) {
      const rows = await db
        .select({ mediaKey: neverGet.mediaKey })
        .from(neverGet)
        .where(eq(neverGet.mediaKey, mediaKey))
        .limit(1)
      return rows.length > 0
    },
    async put(entry) {
      await db
        .insert(neverGet)
        .values(entry)
        .onConflictDoUpdate({ target: neverGet.mediaKey, set: { title: entry.title, note: entry.note } })
      const rows = await db.select().from(neverGet).where(eq(neverGet.mediaKey, entry.mediaKey)).limit(1)
      return rows[0] ?? entry
    },
    async delete(mediaKey) {
      const rows = await db
        .delete(neverGet)
        .where(eq(neverGet.mediaKey, mediaKey))
        .returning({ key: neverGet.mediaKey })
      return rows.length > 0
    },
  }
}

export function createMemberNeverGetRepo(db: Db): MemberNeverGetRepo {
  const one = (userId: string, mediaKey: string) =>
    and(eq(memberNeverGet.userId, userId), eq(memberNeverGet.mediaKey, mediaKey))
  return {
    async list(userId) {
      return db
        .select({
          mediaKey: memberNeverGet.mediaKey,
          title: memberNeverGet.title,
          note: memberNeverGet.note,
          createdAt: memberNeverGet.createdAt,
        })
        .from(memberNeverGet)
        .where(eq(memberNeverGet.userId, userId))
        .orderBy(desc(memberNeverGet.createdAt))
    },
    async has(userId, mediaKey) {
      const rows = await db
        .select({ mediaKey: memberNeverGet.mediaKey })
        .from(memberNeverGet)
        .where(one(userId, mediaKey))
        .limit(1)
      return rows.length > 0
    },
    async put(userId, entry) {
      await db
        .insert(memberNeverGet)
        .values({ userId, ...entry })
        .onConflictDoUpdate({
          target: [memberNeverGet.userId, memberNeverGet.mediaKey],
          set: { title: entry.title, note: entry.note },
        })
      const rows = await db.select().from(memberNeverGet).where(one(userId, entry.mediaKey)).limit(1)
      const row = rows[0]
      return row ? { mediaKey: row.mediaKey, title: row.title, note: row.note, createdAt: row.createdAt } : entry
    },
    async delete(userId, mediaKey) {
      const rows = await db
        .delete(memberNeverGet)
        .where(one(userId, mediaKey))
        .returning({ key: memberNeverGet.mediaKey })
      return rows.length > 0
    },
  }
}

export function createRequestPoliciesRepo(db: Db): RequestPoliciesRepo {
  const get = async (userId: string): Promise<RequestPolicy> => {
    const rows = await db.select().from(requestPolicies).where(eq(requestPolicies.userId, userId)).limit(1)
    return rows[0] ? toPolicy(rows[0]) : { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS } }
  }
  return {
    async autoApproves(userId) {
      return (await get(userId)).autoApprove
    },
    async set(userId, autoApprove, now) {
      await db
        .insert(requestPolicies)
        .values({ userId, autoApprove, updatedAt: now })
        .onConflictDoUpdate({ target: requestPolicies.userId, set: { autoApprove, updatedAt: now } })
    },
    get,
    async list() {
      const rows = await db.select().from(requestPolicies)
      return new Map(rows.map((row) => [row.userId, toPolicy(row)]))
    },
    async update(userId, patch, now) {
      const next = { ...(await get(userId)), ...patch }
      const columns = {
        autoApprove: next.autoApprove,
        weeklyMovies: next.weeklyQuotas.movie,
        weeklySeasons: next.weeklyQuotas.tv,
        weeklyAlbums: next.weeklyQuotas.music,
        weeklyBooks: next.weeklyQuotas.book,
        updatedAt: now,
      }
      await db
        .insert(requestPolicies)
        .values({ userId, ...columns })
        .onConflictDoUpdate({ target: requestPolicies.userId, set: columns })
      return get(userId)
    },
  }
}

function toPolicy(row: typeof requestPolicies.$inferSelect): RequestPolicy {
  return {
    autoApprove: row.autoApprove,
    weeklyQuotas: { movie: row.weeklyMovies, tv: row.weeklySeasons, music: row.weeklyAlbums, book: row.weeklyBooks },
  }
}
