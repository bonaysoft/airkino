// Books fetched: a download is laid out as `Ebooks/Author/Title (Year)/…` or `Audiobooks/…`,
// keeping only the asked-for format, and the indexers are searched by title and author.

import { type BookLibraryKind, bookCard, bookKey, downloadBookFormat } from '@server/modules/library'
import type { BookFormat } from '@shared/types/library'
import type { BookDetails } from '@shared/types/metadata'
import type { AcquisitionKind } from './kind'

export function createBookAcquisitionKind(library: BookLibraryKind): AcquisitionKind {
  return {
    id: 'book',

    async archiveSubject(deps, download) {
      if (!library.owns({ mediaKey: download.resourceKey })) return null
      // `Ebooks/Author/Title (Year)/…` or `Audiobooks/…`, keeping only the asked-for kind.
      const format = downloadBookFormat(download.spec.category)
      const shelf = format === 'audiobook' ? 'Audiobooks' : 'Ebooks'
      const book = await library.read(deps, download.resourceKey).catch(() => null)
      if (!book || book.degraded) {
        return {
          kind: 'files',
          folder: `${shelf}/${download.spec.title || download.id}`,
          accept: [shelfAccepts(format)],
        }
      }
      // The catalog keeps the book it read, so the download's files are filed without reading it again.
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
  }
}

function named(book: BookDetails): string {
  return book.firstPublishYear ? `${book.title} (${book.firstPublishYear})` : book.title
}

function shelfAccepts(format: BookFormat): 'audio' | 'book' {
  return format === 'audiobook' ? 'audio' : 'book'
}
