import { isBookMediaKey } from '@shared/book-address'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import type { BookFormat } from '@shared/types/library'
import type { BookDetails } from '@shared/types/metadata'
import { placeBookFile } from '../../domain/book-file'
import { bookKey } from '../../domain/item-keys'
import type { CatalogCard, CatalogNode } from '../../ports'
import type { LibraryKind, LibraryKindDeps, LibraryKindReads } from './kind'

type Deps = LibraryKindDeps

export interface BookLibraryKind extends LibraryKind {
  read(deps: Deps, mediaKey: string): Promise<BookDetails>
}

export function downloadBookFormat(category: string | null | undefined): BookFormat {
  return parseAirkinoDownloadResourceType(category) === 'audiobook' ? 'audiobook' : 'ebook'
}

export function createBookLibraryKind(reads: Pick<LibraryKindReads, 'book'>): BookLibraryKind {
  const readBookCard = async (deps: Deps, mediaKey: string) => {
    const details = await reads.book(deps, mediaKey)
    if (details.degraded) throw new Error('Incomplete AirMeta book record')
    return bookCard(details)
  }

  return {
    id: 'book',

    owns({ mediaKey }) {
      return isBookMediaKey(mediaKey)
    },

    async locate(deps, source) {
      if (source.from !== 'download') return null
      const { file } = source
      const format = downloadBookFormat(file.category)
      const key = bookKey(file.mediaKey, format)
      if (!key || !placeBookFile(file.objectKey, format)) return null
      const node: CatalogNode = (await deps.libraryCatalog.knows(key))
        ? { key }
        : { key, card: await readBookCard(deps, file.mediaKey), fresh: true }
      return { collection: 'books', items: [node] }
    },

    itemKey(mediaKey, format = 'ebook') {
      return bookKey(mediaKey, format)
    },

    async itemOf(deps, mediaKey, { format = 'ebook', card } = {}) {
      const key = bookKey(mediaKey, format)
      if (!key) throw new Error(`Not a book key: ${mediaKey}`)
      const node: CatalogNode = (await deps.libraryCatalog.knows(key))
        ? { key }
        : card
          ? { key, card }
          : { key, card: await readBookCard(deps, mediaKey), fresh: true }
      return (await deps.libraryCatalog.describe({ collection: 'books', items: [node] })).at(-1) as string
    },

    async refresh(deps, item) {
      await deps.libraryCatalog.refreshCard(item.key, await readBookCard(deps, item.mediaKey))
    },

    read(deps, mediaKey) {
      return reads.book(deps, mediaKey)
    },
  }
}

export function bookCard(details: BookDetails): CatalogCard {
  return {
    title: details.title,
    ...(details.firstPublishYear ? { year: details.firstPublishYear } : {}),
    details: {
      ...(details.description ? { overview: details.description } : {}),
      genres: details.subjects ?? [],
      creators: details.authors,
      ...(details.authorRefs ? { authorRefs: details.authorRefs } : {}),
      ...(details.coverUrl ? { posterPath: details.coverUrl } : {}),
    },
  }
}
