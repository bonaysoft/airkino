import type { BookFormat, BookProgress, LibraryBook, LibraryBookDetails } from '@shared/types/library'
import type { RequestSummary } from '@shared/types/requests'
import type { BookAnnotation, BookAnnotationInput, BookAnnotationPatch, BookProgressInput } from '@shared/types/shelf'
import type { Subscription } from '@shared/types/subscriptions'
import { ApiError, apiRequest } from './client'

/** Books → Library: the books the drive holds, newest first, with your progress in each format. */
export async function listLibraryBooks(): Promise<LibraryBook[]> {
  return (await apiRequest<{ items: LibraryBook[] }>('/api/book-library/books', 'Failed to load the book library.'))
    .items
}

/** The books the drive holds by an author, matched by the author's id, with the library's open book requests. */
export function listLibraryBooksByAuthor(authorId: string) {
  return apiRequest<{ items: LibraryBook[]; follow: Subscription | null; requests: RequestSummary[] }>(
    `/api/book-library/books?author=${encodeURIComponent(authorId)}`,
    'Failed to load the book library.',
  )
}

export async function getBookPageState(bookKey: string) {
  try {
    return await apiRequest<Partial<LibraryBookDetails> & { requests?: RequestSummary[] }>(
      `/api/book-library/books/${encodeURIComponent(bookKey)}?include=requests`,
      'Failed to load the book.',
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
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

const annotationsPath = (fileId: string) => `/api/book-library/files/${encodeURIComponent(fileId)}/annotations`

/** Your highlights and notes in one ebook file, in the order you made them. */
export async function listBookAnnotations(fileId: string): Promise<BookAnnotation[]> {
  return (await apiRequest<{ items: BookAnnotation[] }>(annotationsPath(fileId), 'Failed to load your highlights.'))
    .items
}

/** Highlights a passage, with a note if you wrote one. */
export async function createBookAnnotation(fileId: string, input: BookAnnotationInput): Promise<BookAnnotation> {
  return apiRequest<BookAnnotation>(annotationsPath(fileId), 'Failed to save the highlight.', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Changes a highlight's colour or note. */
export async function updateBookAnnotation(
  fileId: string,
  id: string,
  patch: BookAnnotationPatch,
): Promise<BookAnnotation> {
  return apiRequest<BookAnnotation>(
    `${annotationsPath(fileId)}/${encodeURIComponent(id)}`,
    'Failed to save the note.',
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify(patch),
    },
  )
}

/** Removes a highlight and its note. */
export async function deleteBookAnnotation(fileId: string, id: string): Promise<void> {
  await apiRequest<void>(`${annotationsPath(fileId)}/${encodeURIComponent(id)}`, 'Failed to remove the highlight.', {
    method: 'DELETE',
  })
}
