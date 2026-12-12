import { buildMediaKey, parseMediaKey } from '@shared/media-key'
import type { BookDetails, BookSearchItem, ResourcePage } from '@shared/types/metadata'
import {
  type BookListItem,
  BookProviderError,
  type ComposedBookResponses,
  type Metadata,
  type MetadataReadOptions,
} from '../ports'
import type { Deps } from './deps'

type BookReadDeps = Pick<Deps, 'siteSettings' | 'userSettings'> & Metadata

export function doubanCoverPath(url: string | null): string | null {
  return url ? `/api/book-covers/douban?url=${encodeURIComponent(url)}` : null
}

export function bookImage(url: string | null): string | null {
  return url && /^https:\/\/img\d+\.doubanio\.com\//.test(url) ? doubanCoverPath(url) : url
}

export async function readComposedBook<K extends keyof ComposedBookResponses>(
  deps: BookReadDeps,
  path: string,
  params: URLSearchParams,
  kind: K,
  options?: MetadataReadOptions,
): Promise<ComposedBookResponses[K]> {
  if (!deps.composedBooks) throw new BookProviderError('AirMeta books unavailable', 502)
  return deps.composedBooks.read(kind, path, params, options)
}

const workKey = (id: string) => buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id })
export const isbnKey = (id: string) => buildMediaKey({ provider: 'isbn', resourceType: 'book', id })
const doubanKey = (id: string) => buildMediaKey({ provider: 'doubanbook', resourceType: 'book', id })

function card(item: BookListItem, mediaKey: string): BookSearchItem {
  const title = item.title.trim()
  const localizedTitle = item.localizedTitle?.trim()
  const authorRefs = (item.authors ?? []).flatMap(({ name, names, id, doubanId }) =>
    name ? [{ name, names, id: id ?? (doubanId ? `douban-${doubanId}` : null) }] : [],
  )
  return {
    mediaKey,
    title: localizedTitle || title,
    names: item.names,
    authors: authorRefs.map(({ name }) => name),
    authorRefs,
    languages: item.languages ?? [],
    firstPublishYear: item.firstPublishYear,
    coverUrl: bookImage(item.coverUrl),
    isbnCandidates: item.isbns13,
    isbnCount: item.isbnCount ?? item.isbns13.length,
    editionKeys: [],
    aliases: title && localizedTitle && title !== localizedTitle ? [title] : [],
  }
}

export function bookListResults(items: BookListItem[]): BookSearchItem[] {
  return items.flatMap((item) => {
    const douban = item.doubanId ?? item.doubanIds?.[0]
    const key = item.work ? workKey(item.work) : douban ? doubanKey(douban) : null
    return key ? [card(item, key)] : []
  })
}

export async function readBookPage(
  deps: Deps,
  path: string,
  page: number,
  pageSize: number,
  filter: Record<string, string> = {},
  options?: MetadataReadOptions,
): Promise<ResourcePage<BookSearchItem> & { pageSize: number }> {
  const body = await readComposedBook(
    deps,
    path,
    new URLSearchParams({ page: String(page), pageSize: String(pageSize), ...filter }),
    'page',
    options,
  )
  const results = bookListResults(body.items)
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

export async function getBook(deps: BookReadDeps, mediaKey: string, language?: string): Promise<BookDetails> {
  const key = parseMediaKey(mediaKey)
  if (key?.provider === 'openlibrary' && key.resourceType === 'edition') {
    return deps.bookProvider.details(mediaKey)
  }
  if (!key || !['openlibrary', 'isbn', 'doubanbook'].includes(key.provider)) {
    throw new BookProviderError('Unsupported book media key', 400)
  }
  const id = key.provider === 'openlibrary' ? key.id : `${key.provider === 'doubanbook' ? 'douban' : 'isbn'}:${key.id}`
  const book = await readComposedBook(
    deps,
    `works/${encodeURIComponent(id)}`,
    new URLSearchParams(language ? { lang: language } : {}),
    'work',
  )
  const work = book.work ? workKey(book.work) : null
  const canonical = work ?? mediaKey
  const rating = book.rating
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
