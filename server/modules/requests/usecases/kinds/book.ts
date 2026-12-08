import type { AcquisitionKind } from '@server/modules/acquisition'
import { bookKey, type LibraryKind } from '@server/modules/library'
import { isPro } from '@server/modules/platform'
import { isBookMediaKey } from '@shared/book-address'
import {
  AUDIOBOOK_FORMATS,
  audiobookFormat,
  EBOOK_FORMATS,
  type FulfilmentRules,
  formatRank,
  isUpgrade,
} from '@shared/fulfilment-rules'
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
      const { request, rules, now } = run
      const stop = async (nextSearchAt: number | null = null) => {
        await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt })
        return { kind: 'skipped' } as const
      }
      const [format] = await missingFormats(run)
      const arrived = await arrivedAt(run)
      if (format && arrived !== null && now - arrived <= MISSING_FORMAT_SEARCH_MS) {
        const found = await run.search(await acquisition.searchPlan(run.deps, request, { bookFormat: format }))
        if (!found.outcome.choice) return stop(now + run.interval)
        const download = await run.start(found, `${now}:${format}`)
        await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
        return { kind: 'started', downloadIds: [download.id] }
      }
      const current = request.release?.grade ?? null
      const kind = upgradeKindOf(current)
      if (!rules.automation.upgrade || !kind || (await this.followUpAt(run)) === null) return stop()
      if (!(await isPro(run.deps))) return stop()
      const plan = await acquisition.searchPlan(run.deps, request, { bookFormat: kind })
      const found = await run.search(plan, upgradeBookRules(rules, kind, current))
      if (!found.outcome.choice || !isUpgrade(rules, kind, current, found.outcome.choice.grade)) {
        return stop(now + run.interval)
      }
      const download = await run.start(found, `${now}:${kind}:upgrade`)
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
      return { kind: 'started', downloadIds: [download.id] }
    },

    async followUpAt(run) {
      const missing = await missingFormats(run)
      if (missing.length > 0) {
        const arrived = await arrivedAt(run)
        if (arrived !== null && run.now - arrived <= MISSING_FORMAT_SEARCH_MS) return run.now + run.interval
      }
      const current = run.request.release?.grade ?? null
      const kind = upgradeKindOf(current)
      if (!kind) return null
      const best = kind === 'audiobook' ? run.rules.book.audiobookFormat : run.rules.automation.upgradeCeiling[kind]
      return isUpgrade(run.rules, kind, current, best) ? run.now + run.interval : null
    },

    downloadCategory(request, releaseTitle, target) {
      const format = target?.bookFormat ?? request.bookFormat ?? (audiobookFormat(releaseTitle) ? 'audiobook' : 'ebook')
      return `media:${format}`
    },
  }
}

function upgradeKindOf(grade: string | null): 'ebook' | 'audiobook' | null {
  if (!grade) return null
  if ((AUDIOBOOK_FORMATS as readonly string[]).includes(grade)) return 'audiobook'
  if ((EBOOK_FORMATS as readonly string[]).includes(grade)) return 'ebook'
  return null
}

function upgradeBookRules(
  rules: FulfilmentRules,
  kind: 'ebook' | 'audiobook',
  current: string | null,
): FulfilmentRules {
  if (kind === 'audiobook') return rules
  const ceiling = formatRank('ebook', rules.automation.upgradeCeiling.ebook)
  const have = formatRank('ebook', current)
  const wanted = EBOOK_FORMATS.filter((format) => {
    const rank = formatRank('ebook', format)
    return rank > have && rank <= ceiling
  })
  const ebookFormats = (
    wanted.length > 0 ? wanted : [rules.automation.upgradeCeiling.ebook]
  ) as FulfilmentRules['book']['ebookFormats']
  return { ...rules, book: { ...rules.book, ebookFormats } }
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
