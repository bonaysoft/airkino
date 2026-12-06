// The book pages a member opens: search, the charts and discovery, an edition by its ISBN, a
// work's editions and Douban's covers, read from the metadata module's composed books.

import type { DoubanBookList, MetadataReadOptions } from '@server/modules/metadata'
import { addonSources, getBook, isbnKey, readBookPage, resolveSourceTarget } from '@server/modules/metadata'
import type { BookDiscoveryInput } from '@shared/types/views'
import type { Deps } from './deps'

export async function readDoubanCover(deps: Deps, url: string): Promise<Response | null> {
  return (await addonSources(deps, 'doubanbook'))?.doubanbook ? ((await deps.doubanCover?.(url)) ?? null) : null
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
