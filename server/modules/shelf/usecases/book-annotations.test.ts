import { ResourceNotFoundError } from '@server/kernel/errors'
import type { BookLibraryFileRow } from '@server/modules/library/ports'
import { describe, expect, it } from 'vitest'
import type { BookAnnotationRecord, BookAnnotationsRepo } from '../ports'
import {
  createBookAnnotation,
  deleteBookAnnotation,
  getBookAnnotation,
  listBookAnnotations,
  updateBookAnnotation,
} from './book-annotations'
import type { ShelfDeps as Deps } from './deps'

const EPUB = 'file-epub'
const PART = 'file-part'
const NOW = Date.UTC(2026, 11, 4)

function setup() {
  const rows = new Map<string, BookAnnotationRecord & { deletedAt: number | null }>()
  const files: Record<string, Pick<BookLibraryFileRow, 'id' | 'format'>> = {
    [EPUB]: { id: EPUB, format: 'ebook' },
    [PART]: { id: PART, format: 'audiobook' },
  }
  const live = (userId: string, id: string) => {
    const row = rows.get(id)
    return row && row.userId === userId && row.deletedAt === null ? row : null
  }
  const repo: BookAnnotationsRepo = {
    async list(userId, fileId, window) {
      const matching = [...rows.values()].filter(
        (row) => row.userId === userId && row.fileId === fileId && row.deletedAt === null,
      )
      return { items: matching.slice(window.offset, window.offset + window.limit), total: matching.length }
    },
    async get(userId, id) {
      const row = live(userId, id)
      return row ? { ...row } : null
    },
    async create(record) {
      rows.set(record.id, { ...record, deletedAt: null })
    },
    async update(record) {
      const row = live(record.userId, record.id)
      if (row) Object.assign(row, { color: record.color, note: record.note, updatedAt: record.updatedAt })
    },
    async delete(userId, id, now) {
      const row = live(userId, id)
      if (!row) return false
      row.deletedAt = now
      return true
    },
  }
  const deps = {
    bookAnnotationsRepo: repo,
    bookLibraryRepo: { getFile: async (id: string) => files[id] ?? null },
  } as unknown as Deps
  return { deps, rows }
}

const WHOLE = { limit: 100, offset: 0 }
const passage = { location: 'epubcfi(/6/4!/4/2,/1:0,/1:9)', quote: 'Wall-facer', color: 'yellow' as const }

describe('book annotations', () => {
  it("keeps a member's highlight with its note and chapter, blank values as none", async () => {
    const { deps } = setup()
    const created = await createBookAnnotation(deps, 'u1', EPUB, { ...passage, note: '  ', chapter: ' Ch 2 ' }, NOW)
    expect(created).toEqual({
      id: expect.any(String),
      fileId: EPUB,
      ...passage,
      note: null,
      chapter: 'Ch 2',
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z',
    })
    expect((await listBookAnnotations(deps, 'u1', EPUB, WHOLE)).items).toEqual([created])
    expect((await listBookAnnotations(deps, 'u2', EPUB, WHOLE)).items).toEqual([])
  })

  it('changes only what the patch names, and a null or blank note takes the note off', async () => {
    const { deps } = setup()
    const { id } = await createBookAnnotation(deps, 'u1', EPUB, { ...passage, note: 'first' }, NOW)
    expect(await updateBookAnnotation(deps, 'u1', EPUB, id, { color: 'blue' }, NOW + 1)).toMatchObject({
      color: 'blue',
      note: 'first',
      updatedAt: '2026-12-04T00:00:00.001Z',
    })
    expect(await updateBookAnnotation(deps, 'u1', EPUB, id, { note: ' second ' }, NOW + 2)).toMatchObject({
      color: 'blue',
      note: 'second',
    })
    expect((await updateBookAnnotation(deps, 'u1', EPUB, id, { note: null }, NOW + 3)).note).toBeNull()
    expect((await listBookAnnotations(deps, 'u1', EPUB, WHOLE)).items[0]).toMatchObject({ color: 'blue', note: null })
  })

  it('removes a highlight as a tombstone the list skips', async () => {
    const { deps, rows } = setup()
    const { id } = await createBookAnnotation(deps, 'u1', EPUB, passage, NOW)
    await deleteBookAnnotation(deps, 'u1', EPUB, id, NOW + 5)
    expect(rows.get(id)?.deletedAt).toBe(NOW + 5)
    expect((await listBookAnnotations(deps, 'u1', EPUB, WHOLE)).items).toEqual([])
    await expect(deleteBookAnnotation(deps, 'u1', EPUB, id)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('finds no file that is not an ebook, and no annotation of another member or another file', async () => {
    const { deps } = setup()
    await expect(listBookAnnotations(deps, 'u1', PART, WHOLE)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(listBookAnnotations(deps, 'u1', 'missing', WHOLE)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(createBookAnnotation(deps, 'u1', PART, passage)).rejects.toBeInstanceOf(ResourceNotFoundError)
    const { id } = await createBookAnnotation(deps, 'u1', EPUB, passage, NOW)
    await expect(updateBookAnnotation(deps, 'u2', EPUB, id, { color: 'pink' })).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
    await expect(updateBookAnnotation(deps, 'u1', PART, id, { color: 'pink' })).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
    await expect(deleteBookAnnotation(deps, 'u2', EPUB, id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(deleteBookAnnotation(deps, 'u1', PART, id)).rejects.toBeInstanceOf(ResourceNotFoundError)
    expect((await listBookAnnotations(deps, 'u1', EPUB, WHOLE)).items).toHaveLength(1)
  })

  it("reads one of the member's annotations only through the file it marks", async () => {
    const { deps } = setup()
    const created = await createBookAnnotation(deps, 'u1', EPUB, { ...passage, note: 'mark' }, NOW)
    expect(await getBookAnnotation(deps, 'u1', EPUB, created.id)).toEqual(created)
    expect(await getBookAnnotation(deps, 'u1', 'file-other', created.id)).toBeNull()
    expect(await getBookAnnotation(deps, 'u2', EPUB, created.id)).toBeNull()
    expect(await getBookAnnotation(deps, 'u1', EPUB, 'missing')).toBeNull()
  })
})
