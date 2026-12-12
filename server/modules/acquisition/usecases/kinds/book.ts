import { type BookLibraryKind, bookCard, bookKey, downloadBookFormat } from '@server/modules/library'
import { resolveStorageDirectories } from '@shared/download-metadata'
import type { ReleaseSubject } from '@shared/fulfilment-rules'
import { uniqueStrings } from '@shared/indexer-search'
import type { BookFormat } from '@shared/types/library'
import type { BookDetails } from '@shared/types/metadata'
import type { StorageDirectories } from '@shared/types/storage'
import type { AcquisitionKind } from './kind'

export function createBookAcquisitionKind(library: BookLibraryKind): AcquisitionKind {
  return {
    id: 'book',

    async archiveSubject(deps, download, directories?: StorageDirectories | null) {
      if (!library.owns({ mediaKey: download.resourceKey })) return null
      const format = downloadBookFormat(download.spec.category)
      const resolvedDirs = resolveStorageDirectories(directories)
      const shelf = format === 'audiobook' ? resolvedDirs.audiobook : resolvedDirs.ebook
      const book = await library.read(deps, download.resourceKey).catch(() => null)
      if (!book || book.degraded) {
        return {
          kind: 'files',
          folder: `${shelf}/${download.spec.title || download.id}`,
          accept: [shelfAccepts(format)],
        }
      }
      const key = bookKey(download.resourceKey, format)
      if (key) {
        await deps.libraryCatalog
          .describe({ collection: 'books', items: [{ key, card: bookCard(book), fresh: true }] })
          .catch(() => undefined)
      }
      const folder = [shelf, book.authors[0] ?? 'Unknown Author', named(book)].join('/')
      return { kind: 'files', folder, accept: [shelfAccepts(format)] }
    },

    async searchPlan(deps, work, { bookFormat }) {
      const book = await library.read(deps, work.mediaKey)
      const query = [book.title, book.authors[0]].filter(Boolean).join(' ')
      const subject: ReleaseSubject = {
        titles: uniqueStrings([
          book.title,
          book.originalTitle,
          ...book.aliases,
          ...(book.names ?? []).map(({ value }) => value),
        ]),
        year: book.firstPublishYear ? String(book.firstPublishYear) : null,
        imdbId: null,
        tmdbId: null,
      }
      const display = {
        title: book.title,
        year: book.firstPublishYear ? String(book.firstPublishYear) : null,
        imageUrl: book.coverUrl,
      }
      if (bookFormat === 'audiobook') {
        return {
          display,
          mediaKind: 'book',
          target: { kind: 'book', bookFormat: 'audiobook', subject },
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
        target: { kind: 'book', bookFormat: 'ebook', subject },
        inputs: [
          { query, searchType: 'booksearch', categories: [7000, 7020] },
          { query, searchType: 'booksearch' },
        ],
        unreleased: false,
      }
    },
  }
}

function named(book: BookDetails): string {
  return book.firstPublishYear ? `${book.title} (${book.firstPublishYear})` : book.title
}

function shelfAccepts(format: BookFormat): 'audio' | 'book' {
  return format === 'audiobook' ? 'audio' : 'book'
}
