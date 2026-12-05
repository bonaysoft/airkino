// A followed author (BK6), like a followed artist (ADR 0016): the follow is a request on the author's
// key. Once a day their works are read newest first, Open Library's for an Open Library author and
// Douban's for a Douban author, and each one the follow wants becomes an approved book request of
// the follower in the formats they chose, searched by the next scheduled run.

import { generateUuidV7 } from '@server/domain/uuidv7'
import { bookAuthorIdFromKey, parseBookAuthorId } from '@shared/book-address'
import type { BookFormat, BookSearchItem } from '@shared/types'
import { bookAddonBases, doubanSearchItem } from './books'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { notify } from './notifications'
import type { RequestRecord } from './ports'

/** How often a followed author is checked for new works. */
export const AUTHOR_CHECK_MS = 24 * 60 * 60 * 1000
/** Open Library works read per page, newest first. */
const OPEN_LIBRARY_PAGE = 100
/** Douban gives ten books a page. */
const DOUBAN_PAGES = { new: 2, all: 5 } as const
const OPEN_LIBRARY_PAGES = { new: 1, all: 2 } as const

/**
 * Checks a followed author. A work counts as new when it was first published in the year of the
 * follow or later and was not already out at the follow's first check, which records the works it
 * found. Scope `new` requests the new works; `all` requests every work read as well. A work the
 * follower already asked for in a format (a withdrawn request stays withdrawn), or that the drive
 * holds in it, is not requested in that format again. Each new work's request is announced.
 * Returns the ids of the requests made.
 */
export async function fulfilFollowedAuthor(deps: Deps, request: RequestRecord, now: number): Promise<string[]> {
  const authorId = bookAuthorIdFromKey(request.mediaKey)
  if (!authorId) return []
  const scope = request.followScope ?? 'new'
  const works = await readWorks(deps, authorId, scope)
  if (!works) {
    // Douban Book is off: nothing is read, and the follow's first check waits for it.
    await scheduleNext(deps, request, now)
    return []
  }
  const followYear = new Date(request.createdAt).getUTCFullYear()
  const recent = works.filter((work) => work.firstPublishYear !== null && work.firstPublishYear >= followYear)
  let known = request.followKnown
  if (known === null) {
    known = recent.map((work) => work.mediaKey)
    await deps.requestsRepo.setFollowKnown(request.id, known, now)
  }
  const knownKeys = new Set(known)
  const newKeys = new Set(recent.filter((work) => !knownKeys.has(work.mediaKey)).map((work) => work.mediaKey))
  const wanted = scope === 'all' ? works : works.filter((work) => newKeys.has(work.mediaKey))

  const made = wanted.length > 0 ? await requestWorks(deps, request, wanted, newKeys, now) : []
  await scheduleNext(deps, request, now)
  return made
}

function scheduleNext(deps: Deps, request: RequestRecord, now: number): Promise<void> {
  return deps.requestsRepo.setFulfilment(
    request.id,
    { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + AUTHOR_CHECK_MS },
    now,
  )
}

/** The formats a follow gets each book in. */
export function followFormats(request: Pick<RequestRecord, 'followFormat'>): BookFormat[] {
  if (request.followFormat === 'both') return ['ebook', 'audiobook']
  return [request.followFormat === 'audiobook' ? 'audiobook' : 'ebook']
}

async function requestWorks(
  deps: Deps,
  request: RequestRecord,
  wanted: BookSearchItem[],
  newKeys: ReadonlySet<string>,
  now: number,
): Promise<string[]> {
  const userId = request.requestedByUserId
  const formats = followFormats(request)
  const [asked, held] = await Promise.all([
    deps.requestsRepo.listForRequester(
      userId,
      wanted.map((work) => work.mediaKey),
      { includeWithdrawn: true },
    ),
    deps.bookLibraryRepo.listFiles(),
  ])
  const taken = new Set([
    ...asked.map((item) => `${item.mediaKey} ${item.bookFormat ?? 'ebook'}`),
    ...held.map((row) => `${row.book.bookKey} ${row.format}`),
  ])
  const made: string[] = []
  for (const work of wanted) {
    for (const format of formats) {
      if (taken.has(`${work.mediaKey} ${format}`)) continue
      const created = await deps.requestsRepo.create({
        id: generateUuidV7(),
        requestedByUserId: userId,
        mediaKey: work.mediaKey,
        seasonNumber: null,
        // An ebook request stores no format, as every book request before audiobooks did.
        bookFormat: format === 'audiobook' ? 'audiobook' : null,
        display: {
          title: work.title,
          year: work.firstPublishYear ? String(work.firstPublishYear) : null,
          imageUrl: work.coverUrl,
        },
        createdAt: now,
        // The follow was approved, so what it brings is too.
        status: 'approved',
      })
      if (!created) continue
      made.push(created.id)
      await deps.requestsRepo.setFulfilment(
        created.id,
        { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: null, nextSearchAt: now },
        now,
      )
      if (newKeys.has(work.mediaKey)) {
        await notify(
          deps,
          {
            event: 'new-book',
            requesterId: userId,
            payload: { title: work.title, year: created.display.year, author: request.display.title, format },
          },
          now,
        )
      }
    }
  }
  return made
}

/**
 * The author's works, newest first: Open Library's for an Open Library author, Douban's for a
 * Douban one. Null while Douban Book is off for a Douban author.
 */
async function readWorks(deps: Deps, authorId: string, scope: 'new' | 'all'): Promise<BookSearchItem[] | null> {
  const author = parseBookAuthorId(authorId)
  if (!author) return null
  const works: BookSearchItem[] = []
  if (author.source === 'openlibrary') {
    const source = await resolveSourceTarget(deps, 'openlibrary')
    for (let page = 1; page <= OPEN_LIBRARY_PAGES[scope]; page += 1) {
      const result = await deps.bookProvider.authorWorks(source, author.id, page, OPEN_LIBRARY_PAGE, 'newest')
      works.push(...result.results)
      if (page >= result.totalPages) break
    }
    return works
  }
  const douban = deps.bookAddons ? (await bookAddonBases(deps)).douban : null
  if (!douban || !deps.bookAddons) return null
  for (let page = 1; page <= DOUBAN_PAGES[scope]; page += 1) {
    const result = await deps.bookAddons.doubanAuthorWorks(douban, author.id, page, 'newest')
    works.push(...result.items.map(doubanSearchItem))
    if (page * result.pageSize >= result.total) break
  }
  return works
}
