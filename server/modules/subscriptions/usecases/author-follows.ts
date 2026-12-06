// A followed author's works (BK6, ADR 0022), read for the subscription check: Open Library's for an
// Open Library author and Douban's for a Douban author, newest first.

import { addonSources, listBookAuthorWorks } from '@server/modules/metadata'
import { parseBookAuthorId } from '@shared/book-address'
import type { BookSearchItem } from '@shared/types/metadata'
import type { SubscriptionScope } from '@shared/types/subscriptions'
import type { Deps } from './deps'

/** Open Library works read per page, newest first. */
const OPEN_LIBRARY_PAGE = 50
/** Douban gives ten books a page. */
const DOUBAN_PAGES = { new: 2, all: 5 } as const
const OPEN_LIBRARY_PAGES = { new: 2, all: 4 } as const

/**
 * The author's works, newest first: a few pages for a follow of new works, more for one of every
 * work. Null while Douban Book is off for a Douban author.
 */
export async function readAuthorWorks(
  deps: Deps,
  authorId: string,
  scope: SubscriptionScope,
): Promise<BookSearchItem[] | null> {
  const author = parseBookAuthorId(authorId)
  if (!author) return null
  const works: BookSearchItem[] = []
  const douban = author.source === 'douban'
  if (douban && !(await addonSources(deps, 'doubanbook'))?.doubanbook) return null
  const pages = douban ? DOUBAN_PAGES[scope] : OPEN_LIBRARY_PAGES[scope]
  for (let page = 1; page <= pages; page += 1) {
    const result = await listBookAuthorWorks(deps, authorId, page, douban ? 10 : OPEN_LIBRARY_PAGE, 'newest')
    works.push(...result.results)
    if (page >= result.totalPages) break
  }
  return works
}
