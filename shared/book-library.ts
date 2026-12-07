import type { BookFormat, LibraryBook } from './types/library'

export const BOOK_LIBRARY_FORMATS = ['all', 'ebook', 'audiobook'] as const
export const BOOK_READING_STATES = ['reading', 'finished', 'unread'] as const
export const BOOK_LIBRARY_SORTS = ['added', 'recent', 'title', 'author'] as const
export const BOOK_LIBRARY_ORDER_BY = {
  added: 'addedAt desc',
  recent: 'readAt desc',
  title: 'title asc',
  author: 'author asc',
} as const

export type BookLibraryFormat = (typeof BOOK_LIBRARY_FORMATS)[number]
export type BookReadingState = (typeof BOOK_READING_STATES)[number]
export type BookLibrarySort = (typeof BOOK_LIBRARY_SORTS)[number]
export type BookLibraryOrderBy = (typeof BOOK_LIBRARY_ORDER_BY)[BookLibrarySort]
export const BOOK_LIBRARY_ORDERS = Object.values(BOOK_LIBRARY_ORDER_BY) as [BookLibraryOrderBy, ...BookLibraryOrderBy[]]

const FINISHED_SHARE = 0.98

export interface BookLibraryFilter {
  format: BookLibraryFormat
  state?: BookReadingState
  subject?: string
  sort: BookLibrarySort
}

export function bookReadingState(book: Pick<LibraryBook, 'formats' | 'progress'>, format: BookLibraryFormat) {
  const formats: BookFormat[] = format === 'all' ? book.formats : [format]
  const progress = book.progress.filter((item) => formats.includes(item.format))
  if (progress.some((item) => item.fraction >= FINISHED_SHARE)) return 'finished'
  return progress.length > 0 ? 'reading' : 'unread'
}

export function filterBookLibrary(books: readonly LibraryBook[], filter: BookLibraryFilter): LibraryBook[] {
  const kept = books.filter(
    (book) =>
      (filter.format === 'all' || book.formats.includes(filter.format)) &&
      (!filter.subject || book.subjects.includes(filter.subject)) &&
      (!filter.state || bookReadingState(book, filter.format) === filter.state),
  )
  return sortBookLibrary(kept, filter.sort)
}

export function bookLibraryFacets(books: readonly LibraryBook[]) {
  return {
    subjects: [...new Set(books.flatMap((book) => book.subjects))].sort((a, b) => a.localeCompare(b)),
    formatCounts: {
      all: books.length,
      ebook: books.filter((book) => book.formats.includes('ebook')).length,
      audiobook: books.filter((book) => book.formats.includes('audiobook')).length,
    },
  }
}

function sortBookLibrary(books: LibraryBook[], sort: BookLibrarySort): LibraryBook[] {
  if (sort === 'title') return books.sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'author') return books.sort((a, b) => (a.authors[0] ?? '').localeCompare(b.authors[0] ?? ''))
  if (sort === 'recent') {
    const last = (book: LibraryBook) =>
      book.progress.reduce((max, item) => (item.updatedAt > max ? item.updatedAt : max), '')
    return books.sort((a, b) => last(b).localeCompare(last(a)) || b.addedAt.localeCompare(a.addedAt))
  }
  return books.sort((a, b) => b.addedAt.localeCompare(a.addedAt))
}
