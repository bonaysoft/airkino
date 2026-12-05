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
    async save(rows) {
      for (const row of rows) records.set(key(row), row)
    },
  }
}
