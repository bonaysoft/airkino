import { parseMediaKey } from '@shared/media-key'
import type { BookDetails, BookDiscoveryInput, BookSearchItem } from '@shared/types'
import { readChartEntries } from './charts'
import { apiRequest, apiResourcePage, query } from './client'

export async function searchBooks(input: { query: string; page: number; pageSize?: number }) {
  return apiResourcePage<BookSearchItem>(
    `/api/catalog/books${query({ q: input.query, page: input.page, pageSize: input.pageSize })}`,
    'Failed to search books.',
  )
}

export async function discoverBooks(input: BookDiscoveryInput) {
  if (input.mode === 'trending') {
    const periods = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }
    return readChartEntries<BookSearchItem>('books-trending', {
      period: periods[input.period],
      page: input.page,
      pageSize: input.pageSize,
    })
  }
  return apiResourcePage<BookSearchItem>(
    `/api/catalog/books${query({
      subject: input.mode === 'author' ? undefined : input.subject,
      author: input.mode === 'author' ? input.author : undefined,
      page: input.page,
      pageSize: input.pageSize,
    })}`,
    'Failed to load books.',
  )
}

/** The Douban book lists AirMeta keeps warm: the Top 250 and new books (新书速递). */
export type DoubanBookChart = 'top250' | 'new'

export async function readDoubanBookChart(chart: DoubanBookChart, input: { page: number; pageSize: number }) {
  return readChartEntries<BookSearchItem>(`books-douban-${chart}`, input)
}

export async function getBookDetails(mediaKey: string, language?: string) {
  const key = parseMediaKey(mediaKey)
  return apiRequest<BookDetails>(
    `/api/catalog/${key?.resourceType === 'edition' ? 'book-editions' : 'books'}/${encodeURIComponent(mediaKey)}${query({ language })}`,
    'Failed to load book details.',
  )
}
