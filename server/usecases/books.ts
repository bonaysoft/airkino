import { isBookMediaKey } from '@shared/book-address'
import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type {
  BookCover,
  BookDetails,
  BookDiscoveryInput,
  BookEditionSummary,
  BookRating,
  BookSearchItem,
  ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import {
  BookProviderError,
  type DoubanBookEdition,
  type DoubanBookHit,
  type DoubanBookList,
  type GoogleBooksVolume,
  type MetadataReadOptions,
} from './ports'
import { MetadataBusyError } from './resource-errors'

/** How many of a book's Chinese ISBNs are looked up on Douban. */
const DOUBAN_ISBN_LOOKUPS = 3
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/

/**
 * Where a page reads a Douban cover: through Airkino, since Douban's image host refuses pages of
 * other sites.
 */
export function doubanCoverPath(url: string | null): string | null {
  return url ? `/api/book-covers/douban?url=${encodeURIComponent(url)}` : null
}

/** A Douban cover while Douban Book is on; null otherwise. */
export async function readDoubanCover(deps: Deps, url: string): Promise<Response | null> {
  const { douban } = await bookAddonBases(deps)
  return douban && deps.bookAddons ? deps.bookAddons.doubanCover(url) : null
}

/** Where Douban Book and Google Books are read; null for one that is off or cannot be read. */
export async function bookAddonBases(deps: Deps): Promise<{ douban: string | null; google: string | null }> {
  if (!deps.bookAddons) return { douban: null, google: null }
  const [douban, google] = await Promise.all([
    addonSources(deps, 'doubanbook').catch(() => null),
    addonSources(deps, 'googlebooks').catch(() => null),
  ])
  return { douban: douban?.doubanbook ?? null, google: google?.googlebooks ?? null }
}

/**
 * Book reads go through the Open Library source the admin chose (official or custom). A query
 * written in Chinese, Japanese or Korean also searches Douban Book on the first page; a Douban book
 * that is a work Open Library already found is not listed twice.
 */
export async function searchBooks(
  deps: Deps,
  query: string,
  page: number,
  pageSize: number,
  options?: MetadataReadOptions,
): Promise<ResourcePage<BookSearchItem>> {
  const source = await resolveSourceTarget(deps, 'openlibrary', undefined, options)
  const openLibrary = deps.bookProvider.search(source, query, page, pageSize)
  if (page !== 1 || !CJK.test(query)) return dedupeByIsbn(await openLibrary)
  const [found, hits] = await Promise.all([openLibrary.catch((error: unknown) => ({ error })), searchDouban()])
  async function searchDouban() {
    const base = (await addonSources(deps, 'doubanbook', options))?.doubanbook
    if (!base || !deps.bookAddons) return []
    return options ? deps.bookAddons.doubanSearch(base, query, options) : deps.bookAddons.doubanSearch(base, query)
  }
  options?.signal?.throwIfAborted()
  if ('error' in found) {
    if (hits.length === 0) throw found.error
    if (found.error instanceof MetadataBusyError) options?.onBusy?.(found.error.retryAfterSeconds)
    const results = mergeSearch([], hits)
    return { results, page, totalPages: 1, totalResults: results.length }
  }
  const results = mergeSearch(dedupeByIsbn(found).results, hits)
  const added = results.length - found.results.length
  return { ...found, results, totalResults: found.totalResults + Math.max(0, added) }
}

/** Drops a later work that shares an ISBN with an earlier one. */
function dedupeByIsbn(page: ResourcePage<BookSearchItem>): ResourcePage<BookSearchItem> {
  const seen = new Set<string>()
  const results = page.results.filter((item) => {
    if (item.isbnCandidates.some((isbn) => seen.has(isbn))) return false
    for (const isbn of item.isbnCandidates) seen.add(isbn)
    return true
  })
  return { ...page, results }
}

/**
 * Douban's hits in its order, each edition of one work (same title) once, the most
 * rated standing for it. A work Open Library found takes the place of its Douban hit, borrowing
 * its cover when it has none; Open Library's other works follow.
 */
function mergeSearch(openLibrary: BookSearchItem[], hits: DoubanBookHit[]): BookSearchItem[] {
  const groups = new Map<string, DoubanBookHit[]>()
  for (const hit of hits) {
    // One search's hits with one title are editions of one work, however Douban credits each.
    const key = workTitle(hit)
    groups.set(key, [...(groups.get(key) ?? []), hit])
  }
  const used = new Set<BookSearchItem>()
  const results: BookSearchItem[] = []
  for (const group of groups.values()) {
    const best = group.reduce((top, hit) => ((hit.votes ?? 0) > (top.votes ?? 0) ? hit : top))
    const work = openLibrary.find((item) => !used.has(item) && sameWork(item, best))
    if (work) {
      used.add(work)
      results.push(work.coverUrl ? work : { ...work, coverUrl: doubanCoverPath(best.coverUrl) })
    } else {
      results.push(doubanSearchItem(best))
    }
  }
  return [...results, ...openLibrary.filter((item) => !used.has(item))]
}

/** The hit's title without the author's name some editions put before it (`刘慈欣 带上她的眼睛`). */
function workTitle(hit: DoubanBookHit): string {
  const author = hit.authors[0]
  const title = author && hit.title.startsWith(`${author} `) ? hit.title.slice(author.length + 1) : hit.title
  return normalizeTitle(title)
}

function sameWork(item: BookSearchItem, hit: DoubanBookHit): boolean {
  const title = workTitle(hit)
  if (![item.title, ...item.aliases].some((value) => normalizeTitle(value) === title)) return false
  const author = normalizeName(hit.authors[0] ?? '')
  return !author || item.authors.some((name) => normalizeName(name) === author)
}

const normalizeTitle = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
export const normalizeName = (value: string) => normalizeTitle(value.replace(/^[[(（【][^\])）】]*[\])）】]/u, ''))

export function doubanSearchItem(hit: DoubanBookHit): BookSearchItem {
  return {
    mediaKey: buildMediaKey({ provider: 'doubanbook', resourceType: 'book', id: hit.id }),
    title: hit.title,
    authors: hit.authors,
    languages: [],
    firstPublishYear: hit.year,
    coverUrl: doubanCoverPath(hit.coverUrl),
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
  }
}

/** Douban's Top 250 lists twenty-five books a page. */
const TOP250_PAGE = 25
const TOP250_SIZE = 250

/**
 * A Douban book list AirMeta keeps warm, paged as Airkino pages: the Top 250, or new books
 * (新书速递), which is one page. Each book goes by its Douban id, so it opens without waiting on
 * a match to Open Library; its page moves to the Open Library work when there is one.
 */
export async function readDoubanBookChart(
  deps: Deps,
  input: { list: DoubanBookList; page: number; pageSize: number },
): Promise<ResourcePage<BookSearchItem>> {
  const { douban } = await bookAddonBases(deps)
  const addons = deps.bookAddons
  if (!douban || !addons) throw new BookProviderError('Douban Book is turned off.', 404)
  const from = (input.page - 1) * input.pageSize
  if (input.list === 'latest') {
    const hits = await addons.doubanList(douban, 'latest', 0)
    return pageOf(hits.slice(from, from + input.pageSize), input, hits.length)
  }
  const to = Math.min(TOP250_SIZE, from + input.pageSize)
  const first = Math.floor(from / TOP250_PAGE) * TOP250_PAGE
  const starts: number[] = []
  for (let start = first; start < to; start += TOP250_PAGE) starts.push(start)
  const pages = await Promise.all(starts.map((start) => addons.doubanList(douban, 'top250', start)))
  return pageOf(pages.flat().slice(from - first, to - first), input, TOP250_SIZE)
}

function pageOf(
  hits: DoubanBookHit[],
  input: { page: number; pageSize: number },
  total: number,
): ResourcePage<BookSearchItem> {
  return {
    // Douban's lists are of editions in Chinese.
    results: hits.map((hit) => ({ ...doubanSearchItem(hit), languages: ['chi'] })),
    page: input.page,
    totalPages: Math.ceil(total / input.pageSize),
    totalResults: total,
  }
}

export async function discoverBooks(deps: Deps, input: BookDiscoveryInput): Promise<ResourcePage<BookSearchItem>> {
  return deps.bookProvider.discover(await resolveSourceTarget(deps, 'openlibrary'), input)
}

/**
 * A book from Open Library, with what Douban Book and Google Books know of its editions by ISBN:
 * the Chinese title for a reader in Chinese, a description, a reader score, the page count,
 * publisher, translators and series.
 *
 * A book named by its ISBN (`isbn:book:<isbn13>`) or its Douban id (`doubanbook:book:<id>`) is
 * looked up in AirMeta's id map: one Open Library holds answers as that Open Library work, so the
 * page moves to the work's address. One Open Library does not hold is read from Douban Book, or
 * Google Books by its ISBN, and goes by its ISBN-13, or by its Douban id when it has no ISBN.
 */
export async function getBook(deps: Deps, mediaKey: string, language?: string): Promise<BookDetails> {
  const [source, bases] = await Promise.all([resolveSourceTarget(deps, 'openlibrary'), bookAddonBases(deps)])
  const key = parseMediaKey(mediaKey)
  if (key?.provider === 'openlibrary') {
    const book = await deps.bookProvider.details(source, mediaKey)
    return addEditionFacts(deps, book, bases, language, null)
  }
  if (!key || !isBookMediaKey(mediaKey)) throw new BookProviderError(`Unsupported book media key: ${mediaKey}`, 400)
  const douban = key.provider === 'doubanbook'
  if (douban && (!bases.douban || !deps.bookAddons)) throw new BookProviderError('Douban Book is turned off.', 404)
  const match = deps.bookIds
    ? await deps.bookIds.match({ source: douban ? 'douban' : 'isbn', id: key.id }).catch(() => undefined)
    : undefined
  if (match === null) throw new BookProviderError('Book not found.', 404)
  // A Douban book Open Library holds still opens when Douban cannot be read; its edition only adds facts.
  const edition =
    douban && bases.douban && deps.bookAddons
      ? await deps.bookAddons
          .doubanBook(bases.douban, key.id)
          .catch((error: unknown) => (match?.openLibraryWork ? null : Promise.reject(error)))
      : null
  const isbn = douban ? (match?.isbn13[0] ?? edition?.isbn ?? null) : key.id
  const work = match?.openLibraryWork
    ? await deps.bookProvider.details(
        source,
        buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: match.openLibraryWork }),
      )
    : // Without AirMeta's answer, Open Library is asked for the ISBN itself.
      match === undefined && isbn
      ? await openLibraryByIsbn(deps, source, isbn)
      : null
  if (work) {
    // The book is known to Open Library: it goes by Open Library's work from here on.
    const canonical = work.workKey ?? (work.mediaKey.startsWith('openlibrary:work:') ? work.mediaKey : mediaKey)
    return addEditionFacts(deps, { ...work, mediaKey: canonical }, bases, language, edition)
  }
  // Open Library does not hold the book: it goes by its ISBN-13, or its Douban id without one.
  const ownKey = isbn ? buildMediaKey({ provider: 'isbn', resourceType: 'book', id: isbn }) : mediaKey
  const known =
    edition ?? (bases.douban && deps.bookAddons && isbn ? await deps.bookAddons.doubanByIsbn(bases.douban, isbn) : null)
  if (known) return addEditionFacts(deps, doubanBookDetails(ownKey, known), bases, language, known)
  const google = bases.google && deps.bookAddons && isbn ? await deps.bookAddons.googleByIsbn(bases.google, isbn) : null
  if (google) return mergeEditionFacts(googleBookDetails(ownKey, google), language, null, google)
  throw new BookProviderError('Book not found.', 404)
}

/** Open Library's edition with this ISBN, with what Douban Book and Google Books know of it. */
export async function getBookEdition(deps: Deps, isbn: string, language?: string): Promise<BookDetails> {
  const [source, bases] = await Promise.all([resolveSourceTarget(deps, 'openlibrary'), bookAddonBases(deps)])
  const book = await deps.bookProvider.details(
    source,
    buildMediaKey({ provider: 'isbn', resourceType: 'book', id: isbn }),
  )
  return addEditionFacts(deps, book, bases, language, null)
}

async function openLibraryByIsbn(
  deps: Deps,
  source: Awaited<ReturnType<typeof resolveSourceTarget>>,
  isbn: string,
): Promise<BookDetails | null> {
  return deps.bookProvider
    .details(source, buildMediaKey({ provider: 'isbn', resourceType: 'book', id: isbn }))
    .catch((error: unknown) => {
      if (error instanceof BookProviderError && error.status === 404) return null
      throw error
    })
}

function googleBookDetails(mediaKey: string, volume: GoogleBooksVolume): BookDetails {
  const covers: BookCover[] = volume.coverUrl ? [{ source: 'googlebooks', size: 'medium', url: volume.coverUrl }] : []
  return {
    mediaKey,
    title: volume.title,
    authors: volume.authors,
    languages: volume.language ? [volume.language] : [],
    firstPublishYear: yearOf(volume.publishedDate),
    coverUrl: volume.coverUrl,
    isbnCandidates: volume.isbns,
    editionKeys: [],
    aliases: [],
    description: volume.description,
    subjects: [],
    covers,
    workKey: null,
    editionKey: null,
    editions: [],
  }
}

function doubanBookDetails(mediaKey: string, edition: DoubanBookEdition): BookDetails {
  const cover = doubanCoverPath(edition.coverUrl)
  const covers: BookCover[] = cover ? [{ source: 'doubanbook', size: 'large', url: cover }] : []
  return {
    mediaKey,
    title: edition.title,
    authors: edition.authors,
    authorRefs: edition.authorRefs,
    languages: [],
    firstPublishYear: yearOf(edition.publishDate),
    coverUrl: cover,
    isbnCandidates: edition.isbn ? [edition.isbn] : [],
    editionKeys: [],
    aliases: [edition.subtitle, edition.originalTitle].filter((value): value is string => Boolean(value)),
    description: edition.summary,
    subjects: [],
    covers,
    workKey: null,
    editionKey: null,
    editions: [],
  }
}

async function addEditionFacts(
  deps: Deps,
  book: BookDetails,
  bases: { douban: string | null; google: string | null },
  language: string | undefined,
  known: DoubanBookEdition | null,
): Promise<BookDetails> {
  const addons = deps.bookAddons
  if (!addons || (!bases.douban && !bases.google)) return book
  const asked = parseMediaKey(book.mediaKey)
  const requested = asked?.provider === 'isbn' ? asked.id : null
  const isbns = [...new Set([requested, known?.isbn, ...book.isbnCandidates].filter((isbn): isbn is string => !!isbn))]
  // The reader's own script first: mainland editions in simplified characters, unless the reader
  // reads traditional ones (Taiwan, Hong Kong).
  const preferred: ChineseRegion = /^zh-(tw|hk|mo|hant)/i.test(language ?? '') ? 'tw-hk' : 'mainland'
  const rank = (isbn: string) => (isbn === requested ? 0 : chineseRegion(isbn) === preferred ? 1 : 2)
  const chinese = isbns
    .filter((isbn) => isbn === requested || chineseRegion(isbn))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, DOUBAN_ISBN_LOOKUPS)
  const lookUp = async (douban: string) => {
    const found = await Promise.all(chinese.map((isbn) => addons.doubanByIsbn(douban, isbn)))
    // The first rank that Douban knows wins; within it, the edition most readers rated.
    const best = Math.min(...found.map((edition, index) => (edition ? rank(chinese[index]) : 3)))
    const byIsbn = mostRated(found.filter((edition, index) => edition && rank(chinese[index]) === best))
    if (!language?.toLowerCase().startsWith('zh') || best <= 1) return byIsbn
    // Open Library lists only some editions; a Chinese reader with none in their script gets the
    // most-rated one Douban finds by the book's Chinese title and author.
    return (await searchedEdition(addons, douban, book, preferred)) ?? byIsbn
  }
  const [douban, google] = await Promise.all([
    known ?? (bases.douban ? lookUp(bases.douban) : null),
    bases.google && isbns[0] ? addons.googleByIsbn(bases.google, known?.isbn ?? isbns[0]) : null,
  ])
  return mergeEditionFacts(book, language, douban, google)
}

async function searchedEdition(
  addons: NonNullable<Deps['bookAddons']>,
  douban: string,
  book: BookDetails,
  region: ChineseRegion,
): Promise<DoubanBookEdition | null> {
  const title = [book.title, ...book.aliases].find((value) => CJK.test(value))
  if (!title) return null
  const author = book.authors[0] ?? ''
  const hits = await addons.doubanSearch(douban, `${title} ${author}`.trim())
  const wanted = normalizeTitle(title)
  const matching = hits.filter(
    (hit) => workTitle(hit) === wanted && (!author || normalizeName(hit.authors[0] ?? '') === normalizeName(author)),
  )
  const top = matching.reduce<DoubanBookHit | null>(
    (best, hit) => ((hit.votes ?? 0) > (best?.votes ?? -1) ? hit : best),
    null,
  )
  if (!top) return null
  const edition = await addons.doubanBook(douban, top.id).catch(() => null)
  return edition?.isbn && chineseRegion(edition.isbn) === region ? edition : null
}

function mostRated(editions: Array<DoubanBookEdition | null>): DoubanBookEdition | null {
  const found = editions.filter((edition): edition is DoubanBookEdition => edition !== null)
  return found.reduce<DoubanBookEdition | null>(
    (top, edition) => ((edition.votes ?? 0) > (top?.votes ?? -1) ? edition : top),
    null,
  )
}

type ChineseRegion = 'mainland' | 'tw-hk'

/** Where a Chinese publisher registered the ISBN: mainland China (7), or Taiwan (957, 986) and Hong Kong (962, 988). */
function chineseRegion(isbn: string): ChineseRegion | null {
  const group = isbn.length === 13 ? (isbn.startsWith('978') ? isbn.slice(3) : '') : isbn
  if (group.startsWith('7')) return 'mainland'
  return /^(957|986|962|988)/.test(group) ? 'tw-hk' : null
}

export function mergeEditionFacts(
  book: BookDetails,
  language: string | undefined,
  edition: DoubanBookEdition | null,
  google: GoogleBooksVolume | null,
): BookDetails {
  if (!edition && !google) return book
  const chinese = Boolean(language?.toLowerCase().startsWith('zh'))
  const merged: BookDetails = { ...book }
  if (chinese && edition && normalizeTitle(edition.title) !== normalizeTitle(book.title)) {
    merged.title = edition.title
    merged.originalTitle = book.title
    merged.aliases = [book.title, ...book.aliases.filter((alias) => alias !== edition.title)].slice(0, 8)
  }
  const doubanSummary = edition?.summary ?? null
  merged.description = chinese
    ? (doubanSummary ?? book.description ?? google?.description ?? null)
    : (book.description ?? google?.description ?? doubanSummary)
  merged.rating = bookRating(edition, google, chinese)
  merged.pageCount = edition?.pages ?? google?.pageCount ?? null
  merged.publisher =
    (chinese ? (edition?.publisher ?? google?.publisher) : (google?.publisher ?? edition?.publisher)) ?? null
  merged.translators = edition?.translators ?? []
  merged.series = edition?.series ?? null
  if (!merged.coverUrl) {
    const douban = doubanCoverPath(edition?.coverUrl ?? null)
    merged.coverUrl = douban ?? google?.coverUrl ?? null
    if (douban) merged.covers = [...book.covers, { source: 'doubanbook', size: 'large', url: douban }]
    else if (google?.coverUrl)
      merged.covers = [...book.covers, { source: 'googlebooks', size: 'medium', url: google.coverUrl }]
  }
  if (edition?.isbn && !book.isbnCandidates.includes(edition.isbn)) {
    merged.isbnCandidates = [...book.isbnCandidates, edition.isbn]
  }
  if (!merged.firstPublishYear) merged.firstPublishYear = yearOf(edition?.publishDate) ?? yearOf(google?.publishedDate)
  return merged
}

/** Douban's score for a reader in Chinese, or whichever has more readers behind it. */
function bookRating(
  douban: DoubanBookEdition | null,
  google: GoogleBooksVolume | null,
  chinese: boolean,
): BookRating | null {
  const fromDouban: BookRating | null =
    douban?.rating && douban.votes
      ? {
          source: 'doubanbook',
          value: douban.rating,
          scale: 10,
          votes: douban.votes,
          url: `https://book.douban.com/subject/${douban.id}/`,
        }
      : null
  const fromGoogle: BookRating | null =
    google?.averageRating && google.ratingsCount
      ? {
          source: 'googlebooks',
          value: google.averageRating,
          scale: 5,
          votes: google.ratingsCount,
          url: `https://books.google.com/books?id=${encodeURIComponent(google.id)}`,
        }
      : null
  if (!fromDouban || !fromGoogle) return fromDouban ?? fromGoogle
  return chinese || fromDouban.votes >= fromGoogle.votes ? fromDouban : fromGoogle
}

function yearOf(value: string | null | undefined): number | null {
  const year = value?.match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[1]
  return year ? Number(year) : null
}

export async function listBookEditions(
  deps: Deps,
  mediaKey: string,
  page: number,
  pageSize: number,
): Promise<ResourcePage<BookEditionSummary>> {
  return deps.bookProvider.editions(await resolveSourceTarget(deps, 'openlibrary'), mediaKey, page, pageSize)
}
