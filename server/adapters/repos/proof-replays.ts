import type { createDb } from '@server/db/client'
import { dpopReplays } from '@server/db/schema'
import type { ProofReplayRepo } from '@server/usecases/ports'
import { lt } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createProofReplayRepo(db: Db): ProofReplayRepo {
  return {
    async record(issuer, proofJti, keyThumbprint, expiresAt, now) {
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
