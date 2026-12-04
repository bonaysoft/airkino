import type { createDb } from '@server/db/client'
import { dispatchLanes } from '@server/db/schema'
import type { DispatchLanesRepo } from '@server/usecases/ports'
import { and, eq, isNull, lte, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createDispatchLanesRepo(db: Db): DispatchLanesRepo {
  return {
    async acquire(key, owner, acquiredAt, leaseExpiresAt) {
      await db
        .insert(dispatchLanes)
        .values({ key, leaseOwner: null, leaseExpiresAt: null, nextAllowedAt: null, updatedAt: acquiredAt })
        .onConflictDoNothing()

      const rows = await db
        .update(dispatchLanes)
        .set({ leaseOwner: owner, leaseExpiresAt, updatedAt: acquiredAt })
        .where(
          and(
            eq(dispatchLanes.key, key),
            or(isNull(dispatchLanes.leaseExpiresAt), lte(dispatchLanes.leaseExpiresAt, acquiredAt)),
            or(isNull(dispatchLanes.nextAllowedAt), lte(dispatchLanes.nextAllowedAt, acquiredAt)),
          ),
        )
        .returning()
      if (rows[0]) return { lane: rows[0], acquired: true }

      const current = await db.select().from(dispatchLanes).where(eq(dispatchLanes.key, key)).limit(1)
      if (!current[0]) throw new Error(`Dispatch lane disappeared: ${key}`)
      return { lane: current[0], acquired: false }
    },

    async release(key, owner, nextAllowedAt, releasedAt) {
      await db
        .update(dispatchLanes)
        .set({ leaseOwner: null, leaseExpiresAt: null, nextAllowedAt, updatedAt: releasedAt })
        .where(and(eq(dispatchLanes.key, key), eq(dispatchLanes.leaseOwner, owner)))
    },
  }
}
