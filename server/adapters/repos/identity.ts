import type { createDb } from '@server/db/client'
import { dpopReplays, user } from '@server/db/schema'
import type { AuthenticatedUser, IdentityRepo } from '@server/usecases/identity'
import { and, eq, lt } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createIdentityRepo(db: Db): IdentityRepo {
  return {
    async findUserByExternalIdentity(issuer, subject) {
      const rows = await db
        .select()
        .from(user)
        .where(and(eq(user.issuer, issuer), eq(user.subject, subject)))
        .limit(1)
      const row = rows[0]
      if (!row) return null
      if (row.disabled) return 'disabled'
      return mapUser(row)
    },

    async recordDpopProof(issuer, proofJti, keyThumbprint, expiresAt, now) {
      await db.delete(dpopReplays).where(lt(dpopReplays.expiresAt, now))
      const inserted = await db
        .insert(dpopReplays)
        .values({ issuer, proofJti, keyThumbprint, expiresAt, createdAt: now })
        .onConflictDoNothing()
        .returning({ proofJti: dpopReplays.proofJti })
      return inserted.length === 1
    },
  }
}

export function mapUser(row: typeof user.$inferSelect): AuthenticatedUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    image: row.image,
    role: row.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: row.mustChangePassword,
    interfaceLanguage: row.interfaceLanguage ?? null,
  }
}
