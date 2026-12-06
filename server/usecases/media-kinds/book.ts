// Books: a work's ebook files go on its Book item and its audiobook's parts on its AudioBook item;
// a member may hold either or both. The work is an Open Library work, or a book Open Library does
// not know, by its ISBN-13 or its Douban id.

import { placeBookFile } from '@server/domain/book-file'
import { bookKey, type CatalogCard, type CatalogNode } from '@server/modules/library'
import { RequestItemInvalidError } from '@server/modules/requests'
import { isBookMediaKey } from '@shared/book-address'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import { audiobookFormat } from '@shared/fulfilment-rules'
import { BOOK_FORMATS, type BookDetails, type BookFormat } from '@shared/types'
import { getBook } from '../books'
import type { Deps } from '../deps'
import { readingBookCard } from '../reading-cards'
import { fetchOnce } from './fetch'
import type { MediaKind, RequestView } from './kind'

/** How long after a book arrives its missing format is still looked for. */
export const MISSING_FORMAT_SEARCH_MS = 30 * 24 * 60 * 60 * 1000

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
  requestedItem({ mediaKey, seasonNumber, bookFormat }) {
    if (!isBookMediaKey(mediaKey)) return null
    if (seasonNumber !== undefined) throw new RequestItemInvalidError('Only a series takes a season.')
    // A book is asked for whole, by its ebook's item, unless the audiobook alone is asked for.
    const key = bookKey(mediaKey, bookFormat === 'audiobook' ? 'audiobook' : 'ebook')
    if (!key) throw new RequestItemInvalidError('This item cannot be requested.')
    return key
  },

  async describeRequested(deps, target) {
    const key = this.requestedItem(target)
    if (!key) throw new RequestItemInvalidError('This item cannot be requested.')
    return this.itemOf(deps, target.mediaKey, { format: key.type === 'AudioBook' ? 'audiobook' : 'ebook' })
  },

  alsoCompletedBy(request) {
    // A book asked for whole is done once either format arrives.
    const audiobook = wholeBook(request) ? bookKey(request.mediaKey, 'audiobook') : null
    return audiobook ? [audiobook] : []
  },

  async requestPlans(deps, request) {
    return Promise.all(formatsOf(request).map((bookFormat) => this.searchPlan(deps, request, { bookFormat })))
  },

  async fulfil(run) {
    // The ebook is searched for, and the audiobook when no ebook is found.
    return fetchOnce(run, () => this.requestPlans(run.deps, run.request))
  },

  async followUp(run) {
    const { request, now } = run
    const stop = async () => {
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
      return { kind: 'skipped' } as const
    }
    const [format] = await missingFormats(run)
    const arrived = await arrivedAt(run)
    if (!format || arrived === null || now - arrived > MISSING_FORMAT_SEARCH_MS) return stop()
    const found = await run.search(await this.searchPlan(run.deps, request, { bookFormat: format }))
    if (!found.outcome.choice) {
      await run.note({
        fulfilment: null,
        fulfilmentMessage: null,
        lastSearchedAt: now,
        nextSearchAt: now + run.interval,
      })
      return { kind: 'skipped' }
    }
    const download = await run.start(found, `${now}:${format}`)
    await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
    return { kind: 'started', downloadIds: [download.id] }
  },

  async followUpAt(run) {
    // A book asked for whole looks for the format it still lacks, on the rules' interval.
    if ((await missingFormats(run)).length === 0) return null
    const arrived = await arrivedAt(run)
    return arrived !== null && run.now - arrived <= MISSING_FORMAT_SEARCH_MS ? run.now + run.interval : null
  },

  downloadCategory(request, releaseTitle, target) {
    // The format searched for; or, for a release picked by hand on a book asked for whole, the one its title names.
    const format = target?.bookFormat ?? request.bookFormat ?? (audiobookFormat(releaseTitle) ? 'audiobook' : 'ebook')
    return `airkino:${format}`
  },
}

/** A book request for its ebook's item, which gets the book in every format a release is found in. */
function wholeBook(request: { itemType: string }): boolean {
  return request.itemType === 'Book'
}

/** The formats a request gets, in the order they are searched for. */
function formatsOf(request: { itemType: string }): BookFormat[] {
  return wholeBook(request) ? [...BOOK_FORMATS] : ['audiobook']
}

/** The formats of a book asked for whole the library does not hold yet. */
async function missingFormats({ deps, request }: RequestView): Promise<BookFormat[]> {
  if (!wholeBook(request)) return []
  const keys = BOOK_FORMATS.map((format) => bookKey(request.mediaKey, format))
  if (keys.some((key) => !key)) return []
  const held = await deps.libraryCatalog.holds(keys as NonNullable<(typeof keys)[number]>[])
  return BOOK_FORMATS.filter((_, index) => !held[index])
}

/** When the book first arrived: the earliest of its downloads to complete. */
async function arrivedAt(run: RequestView): Promise<number | null> {
  const completed = (await run.downloads()).flatMap((download) =>
    download.status === 'completed' && download.completedAt ? [Date.parse(download.completedAt)] : [],
  )
  return completed.length > 0 ? Math.min(...completed) : null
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
