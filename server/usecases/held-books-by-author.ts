import type { LibraryBook } from '@shared/types'
import { listLibraryBooks } from './book-files'
import type { Deps } from './deps'
import type { RequestRecord } from './ports'

/** The keys a book request names: an ISBN, a Douban book, or an Open Library work or edition. */
const BOOK_KEY_PREFIXES = ['isbn:book:', 'doubanbook:book:', 'openlibrary:work:', 'openlibrary:edition:']

export async function listHeldBooksByAuthor(deps: Deps, userId: string, id: string): Promise<LibraryBook[]> {
  const library = await listLibraryBooks(deps, userId)
  return library.filter(
    ({ authorIds, authorRefs }) => authorIds?.includes(id) || authorRefs?.some((author) => author.id === id),
  )
}

/**
 * The library's open book requests, so an author's page can mark which of their works are being
 * got: their works are listed by the catalogue page by page, so the page picks its own out.
 */
export function listOpenBookRequests(deps: Deps): Promise<RequestRecord[]> {
  return deps.requestsRepo.listOpenByKeyPrefix(BOOK_KEY_PREFIXES)
}
