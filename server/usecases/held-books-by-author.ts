import type { LibraryBook } from '@shared/types'
import { listLibraryBooks } from './book-files'
import type { Deps } from './deps'

export async function listHeldBooksByAuthor(deps: Deps, userId: string, id: string): Promise<LibraryBook[]> {
  const library = await listLibraryBooks(deps, userId)
  return library.filter(
    ({ authorIds, authorRefs }) => authorIds?.includes(id) || authorRefs?.some((author) => author.id === id),
  )
}
