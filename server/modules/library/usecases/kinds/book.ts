import { isBookMediaKey } from '@shared/book-address'
import { parseDownloadResourceType } from '@shared/download-metadata'
import type { BookFormat } from '@shared/types/library'
import type { BookDetails } from '@shared/types/metadata'
import { bookFileNamesItsFolders, placeBookFile, scannedBookFormat } from '../../domain/book-file'
import { bookKey } from '../../domain/item-keys'
import type { CatalogCard, CatalogNode, FilePlacement } from '../../ports'
import { scanCandidates } from '../scan-candidates'
import type { FileSource, LibraryKind, LibraryKindDeps, LibraryKindReads } from './kind'

type Deps = LibraryKindDeps

export interface BookLibraryKind extends LibraryKind {
  read(deps: Deps, mediaKey: string): Promise<BookDetails>
}

export function downloadBookFormat(category: string | null | undefined): BookFormat {
  return parseDownloadResourceType(category) === 'audiobook' ? 'audiobook' : 'ebook'
}

export function createBookLibraryKind(reads: Pick<LibraryKindReads, 'book'>): BookLibraryKind {
  const readBookCard = async (deps: Deps, mediaKey: string) => bookCard(await reads.book(deps, mediaKey))

  const placeBook = async (
    deps: Deps,
    mediaKey: string,
    format: BookFormat,
    path: string,
    { fromRelease = false } = {},
  ): Promise<FilePlacement | null> => {
    const key = bookKey(mediaKey, format)
    if (!key || !placeBookFile(path, format)) return null
    if (fromRelease && !bookFileNamesItsFolders(path, format)) return null
    const node: CatalogNode = (await deps.libraryCatalog.knows(key))
      ? { key }
      : { key, card: await readBookCard(deps, mediaKey), fresh: true }
    return { collection: 'books', items: [node] }
  }

  return {
    id: 'book',

    owns({ mediaKey }) {
      return isBookMediaKey(mediaKey)
    },

    async locate(deps, source) {
      if (source.from === 'download') {
        const { file } = source
        return placeBook(deps, file.mediaKey, downloadBookFormat(file.category), file.objectKey, {
          fromRelease: true,
        })
      }
      const format = scannedBookFormat(source.path)
      if (!format) return null
      if (source.from === 'match') {
        return source.match.kind === 'book' ? placeBook(deps, source.match.mediaKey, format, source.path) : null
      }
      if (source.collectionType !== 'books') return null
      const mediaKey = await identifyScannedBook(deps, source)
      return mediaKey ? placeBook(deps, mediaKey, format, source.path) : null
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

async function identifyScannedBook(deps: Deps, source: Extract<FileSource, { from: 'scan' }>): Promise<string | null> {
  const guess = deps.scannedFiles.read('books', source.path, source.root, source.directories)
  if (!guess) return null
  const found = await scanCandidates(deps, { ...source, guess }, source.memo)
  const best = found.find((candidate) => candidate.best)
  return best?.kind === 'book' ? best.book.mediaKey : null
}

export function bookCard(details: BookDetails): CatalogCard {
  return {
    title: details.title,
    ...(details.firstPublishYear ? { year: details.firstPublishYear } : {}),
    details: {
      ...(details.description ? { overview: details.description } : {}),
      genres: details.subjects ?? [],
      creators: details.authors,
      ...(details.authorRefs ? { authorRefs: details.authorRefs.map(({ id, name }) => ({ id, name })) } : {}),
      ...(details.coverUrl ? { posterPath: details.coverUrl } : {}),
    },
  }
}
