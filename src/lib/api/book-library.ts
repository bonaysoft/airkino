import type { BookFormat, BookProgress, BookProgressInput, LibraryBook, LibraryBookDetails } from '@shared/types'
import { ApiError, apiRequest } from './client'

/** Books → Library: the books the drive holds, newest first, with your progress in each format. */
export async function listLibraryBooks(): Promise<LibraryBook[]> {
  return (await apiRequest<{ items: LibraryBook[] }>('/api/book-library/books', 'Failed to load the book library.'))
    .items
}

/** A held book's files and your progress; null when the drive holds none of it. */
export async function getLibraryBook(bookKey: string): Promise<LibraryBookDetails | null> {
  try {
    return await apiRequest<LibraryBookDetails>(
      `/api/book-library/books/${encodeURIComponent(bookKey)}`,
      'Failed to load the book.',
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/** Saves where you are in one format of a book. */
export async function saveBookProgress(
  bookKey: string,
  format: BookFormat,
  input: BookProgressInput,
): Promise<BookProgress> {
  return apiRequest<BookProgress>(
    `/api/book-library/books/${encodeURIComponent(bookKey)}/progress/${format}`,
    'Failed to save your place in the book.',
    { method: 'PUT', body: JSON.stringify(input) },
  )
}
