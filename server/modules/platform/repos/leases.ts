import type { createDb } from '@server/db/client'
import { leases } from '@server/db/schema'
import { and, eq, gt, isNotNull, isNull, lt, lte, or } from 'drizzle-orm'
import type { Leases } from '../ports'

type Db = ReturnType<typeof createDb>

export function createLeasesRepo(db: Db): Leases {
  return {
    async acquire(key, owner, now, expiresAt) {
      const claimed = await db
        .insert(leases)
        .values({ key, owner, expiresAt, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: leases.key,
          set: { owner, expiresAt, createdAt: now, updatedAt: now, deletedAt: null },
          // An expired or tombstoned claim holds nothing, so it is taken over.
          setWhere: or(lte(leases.expiresAt, now), isNotNull(leases.deletedAt)),
        })
        .returning({ key: leases.key })
      return claimed.length === 1
    },

    async release(key, owner, now) {
      await db
        .update(leases)
        .set({ expiresAt: now, updatedAt: now })
        .where(and(eq(leases.key, key), eq(leases.owner, owner), gt(leases.expiresAt, now), isNull(leases.deletedAt)))
    },

    // The purge is a hard delete, tombstones included.
    async purgeExpired(expiredBefore) {
      const purged = await db.delete(leases).where(lt(leases.expiresAt, expiredBefore)).returning({ key: leases.key })
      return purged.length
    },
  }
}
