import type { createDb } from '@server/db/client'
import { hostedDownloadUsage } from '@server/db/schema'
import { eq, sql } from 'drizzle-orm'
import type { HostedUsageRepo } from '../ports'

type Db = ReturnType<typeof createDb>

export function createHostedUsageRepo(db: Db): HostedUsageRepo {
  return {
    async get(period) {
      const [row] = await db.select().from(hostedDownloadUsage).where(eq(hostedDownloadUsage.period, period)).limit(1)
      return {
        period,
        downloadedBytes: row?.downloadedBytes ?? 0,
        uploadedBytes: row?.uploadedBytes ?? 0,
      }
    },

    async add(period, { downloadedBytes, uploadedBytes, now }) {
      await db
        .insert(hostedDownloadUsage)
        .values({ period, downloadedBytes, uploadedBytes, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: hostedDownloadUsage.period,
          set: {
            downloadedBytes: sql`${hostedDownloadUsage.downloadedBytes} + ${downloadedBytes}`,
            uploadedBytes: sql`${hostedDownloadUsage.uploadedBytes} + ${uploadedBytes}`,
            updatedAt: now,
          },
        })
    },
  }
}
