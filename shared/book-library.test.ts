import { describe, expect, it } from 'vitest'
import { bookLibraryFacets, bookReadingState, filterBookLibrary } from './book-library'
import type { BookFormat, BookProgress, LibraryBook } from './types/library'

function progress(format: BookFormat, fraction: number, updatedAt = '2026-12-01T00:00:00.000Z'): BookProgress {
  return { format, fileId: `${format}-file`, location: 'loc', fraction, chapter: null, updatedAt }
}

function book(title: string, overrides: Partial<LibraryBook> = {}): LibraryBook {
  return {
    mediaKey: `openlibrary:work:${title}`,
    title,
    authors: [],
    firstPublishYear: null,
    coverUrl: null,
    subjects: [],
    formats: ['ebook'],
    progress: [],
    addedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

const titles = (books: LibraryBook[]) => books.map((item) => item.title)

describe('reading state', () => {
  it('is finished from 98% read, reading below it, and unread with no progress', () => {
    expect(bookReadingState(book('a', { progress: [progress('ebook', 0.98)] }), 'all')).toBe('finished')
    expect(bookReadingState(book('a', { progress: [progress('ebook', 0.979)] }), 'all')).toBe('reading')
    expect(bookReadingState(book('a', { progress: [progress('ebook', 0)] }), 'all')).toBe('reading')
    expect(bookReadingState(book('a'), 'all')).toBe('unread')
  })

  it('is finished when any one of its formats is', () => {
    const both = book('a', {
      formats: ['ebook', 'audiobook'],
      progress: [progress('ebook', 0.2), progress('audiobook', 0.99)],
    })
    expect(bookReadingState(both, 'all')).toBe('finished')
  })

  it('counts only the progress of the format asked for', () => {
    const both = book('a', {
      formats: ['ebook', 'audiobook'],
      progress: [progress('ebook', 0.2), progress('audiobook', 0.99)],
    })
    expect(bookReadingState(both, 'ebook')).toBe('reading')
    expect(bookReadingState(both, 'audiobook')).toBe('finished')
    expect(bookReadingState(book('a', { progress: [progress('ebook', 0.5)] }), 'audiobook')).toBe('unread')
  })

  it('under all formats, ignores progress of a format the book no longer holds', () => {
    const ebookOnly = book('a', { formats: ['ebook'], progress: [progress('audiobook', 1)] })
    expect(bookReadingState(ebookOnly, 'all')).toBe('unread')
  })
})

describe('filtering the book library', () => {
  const dune = book('Dune', {
    authors: ['Frank Herbert'],
    subjects: ['Science fiction'],
    formats: ['ebook', 'audiobook'],
    progress: [progress('audiobook', 0.5, '2026-12-05T00:00:00.000Z')],
    addedAt: '2026-11-01T00:00:00.000Z',
  })
  const emma = book('Emma', {
    authors: ['Jane Austen'],
    subjects: ['Romance'],
    formats: ['ebook'],
    progress: [progress('ebook', 1, '2026-12-03T00:00:00.000Z')],
    addedAt: '2026-11-03T00:00:00.000Z',
  })
  const anonymous = book('Beowulf', {
    authors: [],
    subjects: ['Poetry', 'Romance'],
    formats: ['audiobook'],
    addedAt: '2026-11-02T00:00:00.000Z',
  })
  const books = [dune, emma, anonymous]

  it('keeps the books of the format, subject and state asked for', () => {
    expect(titles(filterBookLibrary(books, { format: 'all', sort: 'added' }))).toEqual(['Emma', 'Beowulf', 'Dune'])
    expect(titles(filterBookLibrary(books, { format: 'audiobook', sort: 'added' }))).toEqual(['Beowulf', 'Dune'])
    expect(titles(filterBookLibrary(books, { format: 'all', subject: 'Romance', sort: 'added' }))).toEqual([
      'Emma',
      'Beowulf',
    ])
    expect(titles(filterBookLibrary(books, { format: 'all', subject: '', sort: 'added' }))).toHaveLength(3)
    expect(titles(filterBookLibrary(books, { format: 'all', state: 'finished', sort: 'added' }))).toEqual(['Emma'])
    expect(titles(filterBookLibrary(books, { format: 'all', state: 'unread', sort: 'added' }))).toEqual(['Beowulf'])
  })

  it('judges the state by the format asked for', () => {
    expect(titles(filterBookLibrary(books, { format: 'ebook', state: 'unread', sort: 'added' }))).toEqual(['Dune'])
    expect(titles(filterBookLibrary(books, { format: 'audiobook', state: 'reading', sort: 'added' }))).toEqual(['Dune'])
  })

  it('sorts by title and by first author, with no author first', () => {
    expect(titles(filterBookLibrary(books, { format: 'all', sort: 'title' }))).toEqual(['Beowulf', 'Dune', 'Emma'])
    expect(titles(filterBookLibrary(books, { format: 'all', sort: 'author' }))).toEqual(['Beowulf', 'Dune', 'Emma'])
    const byAuthor = [book('Z', { authors: ['Austen'] }), book('A', { authors: ['Zola'] })]
    expect(titles(filterBookLibrary(byAuthor, { format: 'all', sort: 'author' }))).toEqual(['Z', 'A'])
  })

  it('sorts by the latest reading, unread books by when they were added', () => {
    const lately = book('Lately', {
      progress: [
        progress('ebook', 0.1, '2026-12-01T00:00:00.000Z'),
        progress('ebook', 0.2, '2026-12-09T00:00:00.000Z'),
      ],
    })
    const older = book('Older', { addedAt: '2026-10-01T00:00:00.000Z' })
    expect(titles(filterBookLibrary([older, ...books, lately], { format: 'all', sort: 'recent' }))).toEqual([
      'Lately',
      'Dune',
      'Emma',
      'Beowulf',
      'Older',
    ])
  })

  it('leaves the books it was given in their order', () => {
    const given = [...books]
    filterBookLibrary(given, { format: 'all', sort: 'title' })
    expect(given).toEqual(books)
  })
})

describe('book library facets', () => {
  it('lists each subject once in order, and counts the books of each format', () => {
    const books = [
      book('a', { subjects: ['Romance', 'Poetry'], formats: ['ebook', 'audiobook'] }),
      book('b', { subjects: ['Poetry'], formats: ['ebook'] }),
      book('c', { subjects: [], formats: ['audiobook'] }),
      book('d', { subjects: ['Adventure'], formats: ['ebook'] }),
    ]
    expect(bookLibraryFacets(books)).toEqual({
      subjects: ['Adventure', 'Poetry', 'Romance'],
      formatCounts: { all: 4, ebook: 3, audiobook: 2 },
    })
  })
})
