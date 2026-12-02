import type { createDb } from '@server/db/client'
import { fulfilmentRules, neverGet, requestPolicies } from '@server/db/schema'
import type { FulfilmentRulesRepo, NeverGetRepo, RequestPoliciesRepo } from '@server/usecases/ports'
import type { FulfilmentRules } from '@shared/fulfilment-rules'
import { desc, eq } from 'drizzle-orm'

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

export function createRequestPoliciesRepo(db: Db): RequestPoliciesRepo {
  return {
    async autoApproves(userId) {
      const rows = await db
        .select({ autoApprove: requestPolicies.autoApprove })
        .from(requestPolicies)
        .where(eq(requestPolicies.userId, userId))
        .limit(1)
      return rows[0]?.autoApprove ?? false
    },
    async set(userId, autoApprove, now) {
      await db
        .insert(requestPolicies)
        .values({ userId, autoApprove, updatedAt: now })
        .onConflictDoUpdate({ target: requestPolicies.userId, set: { autoApprove, updatedAt: now } })
    },
  }
}
