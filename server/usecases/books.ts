import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type { BookDetails, BookDiscoveryInput, BookSearchItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import {
  type BookListItem,
  BookProviderError,
  type ComposedBookResponses,
  type DoubanBookList,
  type MetadataReadOptions,
} from './ports'

export function doubanCoverPath(url: string | null): string | null {
  return url ? `/api/book-covers/douban?url=${encodeURIComponent(url)}` : null
}

export function bookImage(url: string | null): string | null {
  return url && /^https:\/\/img\d+\.doubanio\.com\//.test(url) ? doubanCoverPath(url) : url
}

export async function readDoubanCover(deps: Deps, url: string): Promise<Response | null> {
  return (await addonSources(deps, 'doubanbook'))?.doubanbook ? ((await deps.doubanCover?.(url)) ?? null) : null
}

export async function readComposedBook<K extends keyof ComposedBookResponses>(
  deps: Deps,
  path: string,
  params: URLSearchParams,
  kind: K,
  options?: MetadataReadOptions & { evenIfOff?: boolean },
) {
  const [douban, google] = await Promise.all([
    addonSources(deps, 'doubanbook', options),
    addonSources(deps, 'googlebooks', options),
  ])
  if (!douban?.doubanbook && /^(?:charts\/douban-|(?:works|authors)\/douban%3A)/.test(path)) {
    throw new BookProviderError('Douban Book is turned off.', 404)
  }
  if (!deps.composedBooks) throw new BookProviderError('AirMeta books unavailable', 502)
  const exclude = [...(!douban ? ['douban'] : []), ...(!google ? ['googlebooks'] : [])]
  if (exclude.length) params.set('exclude', exclude.join(','))
  const data = await deps.composedBooks.read(kind, path, params, options)
  return { data, douban: Boolean(douban), google: Boolean(google) }
}

const workKey = (id: string) => buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id })
const isbnKey = (id: string) => buildMediaKey({ provider: 'isbn', resourceType: 'book', id })
const doubanKey = (id: string) => buildMediaKey({ provider: 'doubanbook', resourceType: 'book', id })

function card(item: BookListItem, mediaKey: string): BookSearchItem {
  const authorRefs = (item.authors ?? []).flatMap(({ name, id, doubanId }) =>
    name ? [{ name, id: id ?? (doubanId ? `douban-${doubanId}` : null) }] : [],
  )
  return {
    mediaKey,
    title: item.localizedTitle ?? item.title,
    authors: authorRefs.map(({ name }) => name),
    authorRefs,
    languages: item.languages ?? [],
    firstPublishYear: item.firstPublishYear,
    coverUrl: bookImage(item.coverUrl),
    isbnCandidates: item.isbns13,
    isbnCount: item.isbnCount ?? item.isbns13.length,
    editionKeys: [],
    aliases: item.localizedTitle && item.localizedTitle !== item.title ? [item.title] : [],
  }
}

export async function readBookPage(
  deps: Deps,
  path: string,
  page: number,
  pageSize: number,
  filter: Record<string, string> = {},
  options?: MetadataReadOptions,
): Promise<ResourcePage<BookSearchItem> & { pageSize: number }> {
  const { data: body, douban: includeDouban } = await readComposedBook(
    deps,
    path,
    new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...filter }),
    'page',
    options,
  )
  const results = body.items.flatMap((item) => {
    const douban = item.doubanId ?? item.doubanIds?.[0]
    const key = item.work ? workKey(item.work) : douban && includeDouban ? doubanKey(douban) : null
    return key ? [card(item, key)] : []
  })
  const size = body.pagination.pageSize
  const totalPages = body.pagination.totalPages ?? page + Number(results.length >= size)
  return {
    results,
    page: body.pagination.page,
    pageSize: size,
    totalPages,
    totalResults: body.pagination.total ?? (page - 1) * size + results.length,
  }
}

export function searchBooks(
  deps: Deps,
  q: string,
  page: number,
  pageSize: number,
  options?: MetadataReadOptions,
  language?: string,
) {
  return readBookPage(deps, 'search', page, Math.min(pageSize, 40), language ? { q, lang: language } : { q }, options)
}

export function readDoubanBookChart(deps: Deps, input: { list: DoubanBookList; page: number; pageSize: number }) {
  return readBookPage(
    deps,
    input.list === 'top250' ? 'charts/douban-top250' : 'charts/douban-new',
    input.page,
    Math.min(input.pageSize, 40),
  )
}

export function discoverBooks(deps: Deps, input: BookDiscoveryInput) {
  const { mode, subject, author, page, pageSize, period } = input
  const path =
    mode === 'trending'
      ? 'charts/trending'
      : mode === 'subject'
        ? `subjects/${encodeURIComponent(subject ?? '')}`
        : 'search'
  return readBookPage(
    deps,
    path,
    page,
    Math.min(pageSize, 40),
    mode === 'trending' ? { period } : author ? { author } : {},
  )
}

export async function getBook(
  deps: Deps,
  mediaKey: string,
  language?: string,
  evenIfOff = false,
): Promise<BookDetails> {
  const key = parseMediaKey(mediaKey)
  if (key?.provider === 'openlibrary' && key.resourceType === 'edition') {
    return deps.bookProvider.details(await resolveSourceTarget(deps, 'openlibrary'), mediaKey)
  }
  if (!key || !['openlibrary', 'isbn', 'doubanbook'].includes(key.provider)) {
    throw new BookProviderError('Unsupported book media key', 400)
  }
  const id = key.provider === 'openlibrary' ? key.id : `${key.provider === 'doubanbook' ? 'douban' : 'isbn'}:${key.id}`
  const {
    data: book,
    douban,
    google,
  } = await readComposedBook(
    deps,
    `works/${encodeURIComponent(id)}`,
    new URLSearchParams(language ? { lang: language } : {}),
    'work',
    { evenIfOff },
  )
  const work = book.work ? workKey(book.work) : null
  const isbn = book.requestedId.startsWith('isbn:') ? book.requestedId.slice(5) : book.isbns13[0]
  const canonical = work ?? (isbn ? isbnKey(isbn) : mediaKey)
  const rating = book.rating && (book.rating.source === 'doubanbook' ? douban : google) ? book.rating : null
  const editions = book.editions.map(({ key, title, year, isbn13, language }) => ({
    mediaKey: buildMediaKey({ provider: 'openlibrary', resourceType: 'edition', id: key }),
    openLibraryId: key,
    title,
    publishYear: year,
    languages: language ? [language] : [],
    isbnCandidates: isbn13 ? [isbn13] : [],
  }))
  const item = card(book, canonical)
  return {
    ...item,
    degraded: book.degraded,
    requestedId: book.requestedId,
    authorIds: book.authors?.flatMap(({ id, doubanId }) => [
      ...(id ? [id] : []),
      ...(doubanId ? [`douban-${doubanId}`] : []),
    ]),
    description: book.description,
    subjects: book.subjects,
    covers: item.coverUrl
      ? [{ url: item.coverUrl, size: 'large', source: book.work ? 'openlibrary' : 'doubanbook' }]
      : [],
    workKey: work,
    editionKey: null,
    editionKeys: editions.map(({ mediaKey }) => mediaKey),
    editions,
    originalTitle: book.originalTitle,
    rating: rating
      ? {
          source: rating.source,
          value: rating.value,
          votes: rating.count,
          scale: rating.source === 'doubanbook' ? 10 : 5,
          url: null,
        }
      : null,
    pageCount: book.pages,
    publisher: book.publisher,
    translators: book.translators,
    series: book.series,
  }
}

export async function getBookEdition(deps: Deps, isbn: string, language?: string) {
  const book = await getBook(deps, isbnKey(isbn), language)
  const edition = book.editions.find(({ isbnCandidates }) =>
    isbnCandidates.includes(book.requestedId?.startsWith('isbn:') ? book.requestedId.slice(5) : isbn),
  )
  return {
    ...book,
    mediaKey: isbnKey(book.requestedId?.startsWith('isbn:') ? book.requestedId.slice(5) : isbn),
    editionKey: edition?.mediaKey ?? null,
  }
}

export async function listBookEditions(deps: Deps, mediaKey: string, page: number, pageSize: number) {
  return deps.bookProvider.editions(await resolveSourceTarget(deps, 'openlibrary'), mediaKey, page, pageSize)
}
