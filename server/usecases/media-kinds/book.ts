// Books: a work's ebook files go on its Book item and its audiobook's parts on its AudioBook item;
// a member may hold either or both. The work is an Open Library work, or a book Open Library does
// not know, by its ISBN-13 or its Douban id.

import { placeBookFile } from '@server/domain/book-file'
import { bookKey, type CatalogCard, type CatalogNode } from '@server/modules/library'
import { isBookMediaKey } from '@shared/book-address'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import type { BookDetails, BookFormat } from '@shared/types'
import { getBook } from '../books'
import type { Deps } from '../deps'
import { readingBookCard } from '../reading-cards'
import type { MediaKind } from './kind'

/** The format a book download fetches, read from its category; an uncategorised one is an ebook. */
export function downloadBookFormat(category: string | null | undefined): BookFormat {
  return parseAirkinoDownloadResourceType(category) === 'audiobook' ? 'audiobook' : 'ebook'
}

export const bookKind: MediaKind = {
  id: 'book',

  owns({ mediaKey }) {
    return isBookMediaKey(mediaKey)
  },

  async archiveSubject(deps, download) {
    if (!isBookMediaKey(download.resourceKey)) return null
    // `Ebooks/Author/Title (Year)/…` or `Audiobooks/…`, keeping only the asked-for kind.
    const format = downloadBookFormat(download.spec.category)
    const shelf = format === 'audiobook' ? 'Audiobooks' : 'Ebooks'
    const book = await getBook(deps, download.resourceKey).catch(() => null)
    if (!book || book.degraded) {
      return { kind: 'files', folder: `${shelf}/${download.spec.title || download.id}`, accept: [shelfAccepts(format)] }
    }
    // The catalog keeps the book it read, so the download's files are filed without reading it again.
    const key = bookKey(download.resourceKey, format)
    if (key) {
      await Promise.all([
        saveReadingCard(deps, download.resourceKey, book),
        deps.libraryCatalog.describe({ collection: 'books', items: [{ key, card: bookCard(book) }] }),
      ]).catch(() => undefined)
    }
    const folder = [shelf, book.authors[0] ?? 'Unknown Author', named(book)].join('/')
    return { kind: 'files', folder, accept: [shelfAccepts(format)] }
  },

  async locate(deps, source) {
    if (source.from !== 'download') return null
    const { file } = source
    const format = downloadBookFormat(file.category)
    const key = bookKey(file.mediaKey, format)
    if (!key || !placeBookFile(file.objectKey, format)) return null
    const node: CatalogNode = (await deps.libraryCatalog.knows(key))
      ? { key }
      : { key, card: await readBookCard(deps, file.mediaKey) }
    return { collection: 'books', items: [node] }
  },

  async searchPlan(deps, request, { bookFormat }) {
    const book = await getBook(deps, request.mediaKey)
    const query = [book.title, book.authors[0]].filter(Boolean).join(' ')
    const display = {
      title: book.title,
      year: book.firstPublishYear ? String(book.firstPublishYear) : null,
      imageUrl: book.coverUrl,
    }
    if (bookFormat === 'audiobook') {
      // Audiobooks are filed under Audio/Audiobook (3030); some indexers only find them by name.
      return {
        display,
        mediaKind: 'book',
        target: { kind: 'book', bookFormat: 'audiobook' },
        inputs: [
          { query, searchType: 'search', categories: [3030] },
          { query: `${query} audiobook`, searchType: 'search' },
        ],
        unreleased: false,
      }
    }
    return {
      display,
      mediaKind: 'book',
      target: { kind: 'book', bookFormat: 'ebook' },
      inputs: [
        { query, searchType: 'booksearch', categories: [7000, 7020] },
        { query, searchType: 'booksearch' },
      ],
      unreleased: false,
    }
  },

  itemKey(mediaKey, format = 'ebook') {
    return bookKey(mediaKey, format)
  },

  async itemOf(deps, mediaKey, { format = 'ebook', card } = {}) {
    const key = bookKey(mediaKey, format)
    if (!key) throw new Error(`Not a book key: ${mediaKey}`)
    const node: CatalogNode = (await deps.libraryCatalog.knows(key))
      ? { key }
      : { key, card: card ?? (await readBookCard(deps, mediaKey)) }
    return (await deps.libraryCatalog.describe({ collection: 'books', items: [node] })).at(-1) as string
  },
}

function named(book: BookDetails): string {
  return book.firstPublishYear ? `${book.title} (${book.firstPublishYear})` : book.title
}

function shelfAccepts(format: BookFormat): 'audio' | 'book' {
  return format === 'audiobook' ? 'audio' : 'book'
}

/** A book's card, read as its first file is filed when its download did not record it. */
async function readBookCard(deps: Deps, mediaKey: string) {
  const details = await getBook(deps, mediaKey)
  if (details.degraded) throw new Error('Incomplete AirMeta book record')
  await saveReadingCard(deps, mediaKey, details)
  return bookCard(details)
}

/** The reading card the shelves show, kept beside the catalog's. */
async function saveReadingCard(deps: Deps, mediaKey: string, details: BookDetails) {
  await deps.readingCardsRepo?.save({ mediaKey, card: readingBookCard(details), updatedAt: Date.now(), retryAt: 0 })
}

function bookCard(details: BookDetails): CatalogCard {
  return {
    title: details.title,
    ...(details.firstPublishYear ? { year: details.firstPublishYear } : {}),
    details: {
      ...(details.description ? { overview: details.description } : {}),
      genres: details.subjects ?? [],
      creators: details.authors,
      ...(details.coverUrl ? { posterPath: details.coverUrl } : {}),
    },
  }
}
