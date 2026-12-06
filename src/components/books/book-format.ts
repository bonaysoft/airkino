import { bookAddress } from '@shared/book-address'
import type { BookFormat, LibraryBook } from '@shared/types/library'
import type { BookAuthorRef } from '@shared/types/metadata'

/**
 * A book's address under /books: its clean id (`OL27448W`, an ISBN-13 or `douban-<id>`). A key
 * that is no book's (an edition, say) has no page and leads to Books.
 */
function bookBase(mediaKey: string): string {
  const address = bookAddress(mediaKey)
  return address ? `/books/${address}` : '/books'
}

/** An author's page: `OL23919A`, or `douban-<id>` for a Douban author. */
export function authorPath(id: string): string {
  return `/books/authors/${encodeURIComponent(id)}`
}

/** A book's first author, with their page's id when the source gave it. */
export function leadAuthor(book: { authors: string[]; authorRefs?: BookAuthorRef[] }): {
  author: string | null
  authorId: string | null
} {
  const ref = book.authorRefs?.[0]
  return ref ? { author: ref.name, authorId: ref.id } : { author: book.authors[0] ?? null, authorId: null }
}

/** The page of a book; `audio` opens it on its audiobook. */
export function bookPath(mediaKey: string, format?: BookFormat): string {
  const path = bookBase(mediaKey)
  return format === 'audiobook' ? `${path}?f=audio` : path
}

/** The in-browser reader of a held book's ebook. */
export function readerPath(mediaKey: string, fileId?: string): string {
  const path = `${bookBase(mediaKey)}/read`
  return fileId ? `${path}?file=${encodeURIComponent(fileId)}` : path
}

/** A long length as `h:mm:ss`, or `m:ss` under an hour. */
export function formatLongClock(seconds: number): string {
  const whole = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const rest = String(whole % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

/** A file size as `2.1 MB` or `412 MB`. */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) {
    const value = bytes / 1024 ** 2
    return `${value >= 100 ? Math.round(value) : value.toFixed(1)} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** The member's progress in a format of a book, as a whole percent; null when they have not started. */
export function progressPercent(book: Pick<LibraryBook, 'progress'>, format: BookFormat): number | null {
  const progress = book.progress.find((item) => item.format === format)
  return progress ? Math.round(progress.fraction * 100) : null
}

/** The format the member was in last, for a book held in both. */
export function lastFormat(book: Pick<LibraryBook, 'progress' | 'formats'>): BookFormat {
  const [latest] = [...book.progress]
    .filter((item) => book.formats.includes(item.format))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return latest?.format ?? book.formats[0] ?? 'ebook'
}

/** Whether the member has finished this format: the last few percent count as done. */
export function isFinished(book: Pick<LibraryBook, 'progress'>, format: BookFormat): boolean {
  const progress = book.progress.find((item) => item.format === format)
  return Boolean(progress && progress.fraction >= 0.98)
}
