import type { AcquisitionKind } from '@server/modules/acquisition'
import { bookKey, type LibraryKind } from '@server/modules/library'
import { isBookMediaKey } from '@shared/book-address'
import { audiobookFormat } from '@shared/fulfilment-rules'
import { BOOK_FORMATS, type BookFormat } from '@shared/types/library'
import { RequestItemInvalidError } from '../../errors'
import { fetchOnce } from './fetch'
import type { RequestKind, RequestView } from './kind'

export const MISSING_FORMAT_SEARCH_MS = 30 * 24 * 60 * 60 * 1000

export function createBookRequestKind(library: LibraryKind, acquisition: AcquisitionKind): RequestKind {
  return {
    id: 'book',
    requestKinds: ['book'],
    preview: { requestKind: 'book', mediaKey: null },

    requestedItem({ mediaKey, seasonNumber, bookFormat }) {
      if (!isBookMediaKey(mediaKey)) return null
      if (seasonNumber !== undefined) throw new RequestItemInvalidError('Only a series takes a season.')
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
      const audiobook = wholeBook(request) ? bookKey(request.mediaKey, 'audiobook') : null
      return audiobook ? [audiobook] : []
    },

    async requestPlans(deps, request) {
      return Promise.all(formatsOf(request).map((bookFormat) => acquisition.searchPlan(deps, request, { bookFormat })))
    },

    async fulfil(run) {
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
      if ((await missingFormats(run)).length === 0) return null
      const arrived = await arrivedAt(run)
      return arrived !== null && run.now - arrived <= MISSING_FORMAT_SEARCH_MS ? run.now + run.interval : null
    },

    downloadCategory(request, releaseTitle, target) {
      const format = target?.bookFormat ?? request.bookFormat ?? (audiobookFormat(releaseTitle) ? 'audiobook' : 'ebook')
      return `airkino:${format}`
    },
  }
}

function wholeBook(request: { itemType: string }): boolean {
  return request.itemType === 'Book'
}

function formatsOf(request: { itemType: string }): BookFormat[] {
  return wholeBook(request) ? [...BOOK_FORMATS] : ['audiobook']
}

async function missingFormats({ deps, request }: RequestView): Promise<BookFormat[]> {
  if (!wholeBook(request)) return []
  const keys = BOOK_FORMATS.map((format) => bookKey(request.mediaKey, format))
  if (keys.some((key) => !key)) return []
  const held = await deps.libraryCatalog.holds(keys as NonNullable<(typeof keys)[number]>[])
  return BOOK_FORMATS.filter((_, index) => !held[index])
}

async function arrivedAt(run: RequestView): Promise<number | null> {
  const completed = (await run.downloads()).flatMap((download) =>
    download.status === 'completed' && download.completedAt ? [Date.parse(download.completedAt)] : [],
  )
  return completed.length > 0 ? Math.min(...completed) : null
}
