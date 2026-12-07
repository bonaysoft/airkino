import type { BookFormat, BookProgress, LibraryBook, LibraryBookDetails } from '@shared/types/library'
import type { RequestSummary } from '@shared/types/requests'
import type { BookAnnotation, BookAnnotationInput, BookAnnotationPatch, BookProgressInput } from '@shared/types/shelf'
import type { Subscription } from '@shared/types/subscriptions'
import { ApiError, apiRequest } from './client'

export async function listLibraryBooks(): Promise<LibraryBook[]> {
  return (await apiRequest<{ items: LibraryBook[] }>('/api/book-library/books', 'Failed to load the book library.'))
    .items
}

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

export async function listBookAnnotations(fileId: string): Promise<BookAnnotation[]> {
  return (await apiRequest<{ items: BookAnnotation[] }>(annotationsPath(fileId), 'Failed to load your highlights.'))
    .items
}

export async function createBookAnnotation(fileId: string, input: BookAnnotationInput): Promise<BookAnnotation> {
  return apiRequest<BookAnnotation>(annotationsPath(fileId), 'Failed to save the highlight.', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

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

export async function deleteBookAnnotation(fileId: string, id: string): Promise<void> {
  await apiRequest<void>(`${annotationsPath(fileId)}/${encodeURIComponent(id)}`, 'Failed to remove the highlight.', {
    method: 'DELETE',
  })
}
