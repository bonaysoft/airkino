// A member's place in the books the library holds (R17): in each format, on the ebook's item or
// the audiobook's, so each keeps its own. The book library lists a held book with the member's
// progress, which it reads from here.

import {
  type BookLibraryLinks,
  type BookPlace,
  bookFormatItem,
  getHeldBook,
  listHeldBooks,
  toProgress,
} from '@server/modules/library'
import type { BookFormat, BookProgress, LibraryBook, LibraryBookDetails } from '@shared/types/library'
import type { BookProgressInput } from '@shared/types/shelf'
import type { ShelfDeps } from './deps'

/** Past this share of a book, it counts as read, as the cards show it. */
const FINISHED_SHARE = 0.98

/** Every book the drive holds, newest addition first, with the member's progress in each format. */
export function listLibraryBooks(deps: ShelfDeps, userId: string): Promise<LibraryBook[]> {
  return listHeldBooks(deps, (itemIds) => deps.memberStateRepo.placesOf(userId, itemIds))
}

/** A book the drive holds, with its files in reading and listening order; null when it holds none of it. */
export function getLibraryBook(
  deps: ShelfDeps,
  userId: string,
  bookKey: string,
  links: BookLibraryLinks,
): Promise<LibraryBookDetails | null> {
  return getHeldBook(deps, bookKey, links, (itemIds) => deps.memberStateRepo.placesOf(userId, itemIds))
}

/**
 * Records where the member is in one format of a held book. A book nearly finished counts as read
 * (Played).
 */
export async function saveBookProgress(
  deps: ShelfDeps,
  userId: string,
  bookKey: string,
  format: BookFormat,
  input: BookProgressInput,
  now = Date.now(),
): Promise<BookProgress> {
  const itemId = await bookFormatItem(deps, bookKey, format, input.fileId)
  const place: BookPlace = {
    fileId: input.fileId,
    location: input.location,
    fraction: Math.min(1, Math.max(0, input.fraction)),
    chapter: input.chapter ?? null,
  }
  await deps.memberStateRepo.savePlace(userId, itemId, place, place.fraction >= FINISHED_SHARE, now)
  return toProgress(format, { ...place, updatedAt: now })
}
