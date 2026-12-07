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

const FINISHED_SHARE = 0.98

export function listLibraryBooks(deps: ShelfDeps, userId: string): Promise<LibraryBook[]> {
  return listHeldBooks(deps, (itemIds) => deps.memberStateRepo.placesOf(userId, itemIds))
}

export function getLibraryBook(
  deps: ShelfDeps,
  userId: string,
  bookKey: string,
  links: BookLibraryLinks,
): Promise<LibraryBookDetails | null> {
  return getHeldBook(deps, bookKey, links, (itemIds) => deps.memberStateRepo.placesOf(userId, itemIds))
}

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
