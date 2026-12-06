import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError } from '@server/kernel/errors'
import type { BookAnnotation, BookAnnotationInput, BookAnnotationPatch } from '@shared/types'
import type { BookAnnotationRecord } from '../ports'
import type { LibraryDeps } from './deps'

/** The member's highlights and notes in one ebook file, in the order they made them. */
export async function listBookAnnotations(
  deps: LibraryDeps,
  userId: string,
  fileId: string,
): Promise<BookAnnotation[]> {
  await ebookFile(deps, fileId)
  return (await deps.bookAnnotationsRepo.list(userId, fileId)).map(toAnnotation)
}

/** Marks a passage of an ebook file for the member, with a note when they wrote one. */
export async function createBookAnnotation(
  deps: LibraryDeps,
  userId: string,
  fileId: string,
  input: BookAnnotationInput,
  now = Date.now(),
): Promise<BookAnnotation> {
  await ebookFile(deps, fileId)
  const record: BookAnnotationRecord = {
    id: generateUuidV7(now),
    userId,
    fileId,
    location: input.location,
    quote: input.quote,
    color: input.color,
    note: blankToNull(input.note),
    chapter: blankToNull(input.chapter),
    createdAt: now,
    updatedAt: now,
  }
  await deps.bookAnnotationsRepo.create(record)
  return toAnnotation(record)
}

/** Changes an annotation's colour or note; only its owner sees or changes it. */
export async function updateBookAnnotation(
  deps: LibraryDeps,
  userId: string,
  fileId: string,
  id: string,
  patch: BookAnnotationPatch,
  now = Date.now(),
): Promise<BookAnnotation> {
  const current = await deps.bookAnnotationsRepo.get(userId, id)
  if (!current || current.fileId !== fileId) throw new ResourceNotFoundError('Annotation not found.')
  const record: BookAnnotationRecord = {
    ...current,
    color: patch.color ?? current.color,
    note: patch.note === undefined ? current.note : blankToNull(patch.note),
    updatedAt: now,
  }
  await deps.bookAnnotationsRepo.update(record)
  return toAnnotation(record)
}

/** Takes an annotation away; the row stays as a tombstone. */
export async function deleteBookAnnotation(
  deps: LibraryDeps,
  userId: string,
  fileId: string,
  id: string,
  now = Date.now(),
): Promise<void> {
  const current = await deps.bookAnnotationsRepo.get(userId, id)
  if (!current || current.fileId !== fileId || !(await deps.bookAnnotationsRepo.delete(userId, id, now))) {
    throw new ResourceNotFoundError('Annotation not found.')
  }
}

/** Only an ebook file the library holds takes annotations. */
async function ebookFile(deps: LibraryDeps, fileId: string) {
  const file = await deps.bookLibraryRepo.getFile(fileId)
  if (file?.format !== 'ebook') throw new ResourceNotFoundError('Book file not found.')
  return file
}

function blankToNull(value: string | null | undefined): string | null {
  const text = value?.trim()
  return text ? text : null
}

function toAnnotation(record: BookAnnotationRecord): BookAnnotation {
  return {
    id: record.id,
    fileId: record.fileId,
    location: record.location,
    quote: record.quote,
    color: record.color,
    note: record.note,
    chapter: record.chapter,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
  }
}
