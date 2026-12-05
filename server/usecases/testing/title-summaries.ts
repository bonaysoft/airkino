import type { TitleSummariesRepo, TitleSummaryRecord } from '../ports'

export function memoryTitleSummaries(): TitleSummariesRepo {
  const records = new Map<string, TitleSummaryRecord>()
  const key = (row: Pick<TitleSummaryRecord, 'mediaKey' | 'language' | 'isArtworkLocalized'>) =>
    JSON.stringify([row.mediaKey, row.language, row.isArtworkLocalized])
  return {
    async list(locale, keys) {
      return keys.flatMap((mediaKey) => {
        const record = records.get(key({ ...locale, mediaKey }))
        return record ? [record] : []
      })
    },
    async claim(locale, keys, freshSince, now, leaseUntil) {
      return keys.filter((mediaKey) => {
        const id = key({ ...locale, mediaKey })
        const record = records.get(id)
        if (record && (record.retryAt > now || (record.summary && record.readAt >= freshSince))) return false
        records.set(id, {
          ...locale,
          mediaKey,
          summary: record?.summary ?? null,
          readAt: record?.readAt ?? 0,
          retryAt: leaseUntil,
        })
        return true
      })
    },
    async save(rows, leaseUntil) {
      for (const row of rows) {
        const id = key(row)
        const previous = records.get(id)
        if (leaseUntil === undefined ? (previous?.readAt ?? 0) > row.readAt : previous?.retryAt !== leaseUntil) continue
        records.set(id, {
          ...row,
          summary: row.summary ?? previous?.summary ?? null,
          readAt: Math.max(row.readAt, previous?.readAt ?? 0),
        })
      }
    },
  }
}
