import type { BookDetails, BookDiscoveryInput, BookEditionSummary, BookSearchItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'

/** Book reads go through the Open Library source the admin chose (official or custom). */
export async function searchBooks(
  deps: Deps,
  query: string,
  page: number,
  pageSize: number,
): Promise<ResourcePage<BookSearchItem>> {
  return deps.bookProvider.search(await resolveSourceTarget(deps, 'openlibrary'), query, page, pageSize)
}

export async function discoverBooks(deps: Deps, input: BookDiscoveryInput): Promise<ResourcePage<BookSearchItem>> {
  return deps.bookProvider.discover(await resolveSourceTarget(deps, 'openlibrary'), input)
}

export async function getBook(deps: Deps, mediaKey: string): Promise<BookDetails> {
  return deps.bookProvider.details(await resolveSourceTarget(deps, 'openlibrary'), mediaKey)
}

export async function listBookEditions(
  deps: Deps,
  mediaKey: string,
  page: number,
  pageSize: number,
): Promise<ResourcePage<BookEditionSummary>> {
  return deps.bookProvider.editions(await resolveSourceTarget(deps, 'openlibrary'), mediaKey, page, pageSize)
}
