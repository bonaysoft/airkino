import type { createDb } from '@server/db/client'
import { fulfilmentRules, requestPolicies } from '@server/db/schema'
import type { FulfilmentRulesRepo, RequestPoliciesRepo, RequestPolicy } from '@server/usecases/ports'
import type { FulfilmentRules } from '@shared/fulfilment-rules'
import { NO_WEEKLY_QUOTAS } from '@shared/types'
import { eq } from 'drizzle-orm'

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
