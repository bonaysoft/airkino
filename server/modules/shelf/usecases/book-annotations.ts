import type { PageOf, PageWindow } from '@server/kernel/domain/page-window'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError } from '@server/kernel/errors'
import type { BookAnnotation, BookAnnotationInput, BookAnnotationPatch } from '@shared/types/shelf'
import type { BookAnnotationRecord } from '../ports'
import type { ShelfDeps } from './deps'

export async function listBookAnnotations(
  deps: ShelfDeps,
  userId: string,
  fileId: string,
  window: PageWindow,
): Promise<PageOf<BookAnnotation>> {
  await ebookFile(deps, fileId)
  const page = await deps.bookAnnotationsRepo.list(userId, fileId, window)
  return { items: page.items.map(toAnnotation), total: page.total }
}

export async function createBookAnnotation(
  deps: ShelfDeps,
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

export async function getBookAnnotation(
  deps: ShelfDeps,
  userId: string,
  fileId: string,
  id: string,
): Promise<BookAnnotation | null> {
  const record = await deps.bookAnnotationsRepo.get(userId, id)
  return record && record.fileId === fileId ? toAnnotation(record) : null
}

export async function updateBookAnnotation(
  deps: ShelfDeps,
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

export async function deleteBookAnnotation(
  deps: ShelfDeps,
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

async function ebookFile(deps: ShelfDeps, fileId: string) {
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
