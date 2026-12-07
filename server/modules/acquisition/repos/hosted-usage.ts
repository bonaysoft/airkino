import type { createDb } from '@server/db/client'
import { hostedDownloadUsages } from '@server/db/schema'
import { eq, sql } from 'drizzle-orm'
import type { HostedUsageRepo } from '../ports'

type Db = ReturnType<typeof createDb>

export function createHostedUsageRepo(db: Db): HostedUsageRepo {
  return {
    async get(period) {
      const [row] = await db.select().from(hostedDownloadUsages).where(eq(hostedDownloadUsages.period, period)).limit(1)
      return {
        period,
        downloadedBytes: row?.downloadedBytes ?? 0,
        uploadedBytes: row?.uploadedBytes ?? 0,
      }
    },

    async add(period, { downloadedBytes, uploadedBytes, now }) {
      await db
        .insert(hostedDownloadUsages)
        .values({ period, downloadedBytes, uploadedBytes, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: hostedDownloadUsages.period,
          set: {
            downloadedBytes: sql`${hostedDownloadUsages.downloadedBytes} + ${downloadedBytes}`,
            uploadedBytes: sql`${hostedDownloadUsages.uploadedBytes} + ${uploadedBytes}`,
            updatedAt: now,
          },
        })
    },
  }
}
