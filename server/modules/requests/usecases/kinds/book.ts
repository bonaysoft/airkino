// Books asked for: whole, by the ebook's item, which gets every format a release is found in,
// or as an audiobook alone. A book asked for whole looks for the format it still lacks for a
// while after it arrives.

import type { AcquisitionKind } from '@server/modules/acquisition'
import { bookKey, type LibraryKind } from '@server/modules/library'
import { isBookMediaKey } from '@shared/book-address'
import { audiobookFormat } from '@shared/fulfilment-rules'
import { BOOK_FORMATS, type BookFormat } from '@shared/types/library'
import { RequestItemInvalidError } from '../../errors'
import { fetchOnce } from './fetch'
import type { RequestKind, RequestView } from './kind'

/** How long after a book arrives its missing format is still looked for. */
export const MISSING_FORMAT_SEARCH_MS = 30 * 24 * 60 * 60 * 1000

export function createBookRequestKind(library: LibraryKind, acquisition: AcquisitionKind): RequestKind {
  return {
    id: 'book',
    requestKinds: ['book'],
    preview: { requestKind: 'book', mediaKey: null },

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
      return library.itemOf(deps, target.mediaKey, { format: key.type === 'AudioBook' ? 'audiobook' : 'ebook' })
    },

    alsoCompletedBy(request) {
      // A book asked for whole is done once either format arrives.
      const audiobook = wholeBook(request) ? bookKey(request.mediaKey, 'audiobook') : null
      return audiobook ? [audiobook] : []
    },

    async requestPlans(deps, request) {
      return Promise.all(formatsOf(request).map((bookFormat) => acquisition.searchPlan(deps, request, { bookFormat })))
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
      const found = await run.search(await acquisition.searchPlan(run.deps, request, { bookFormat: format }))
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
