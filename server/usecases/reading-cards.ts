import { parseNovelMediaKey } from '@shared/novels'
import type { BookDetails, ReadingCard, ReadingPreview } from '@shared/types'
import { getBook } from './books'
import type { Deps } from './deps'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import { getNovel } from './novels'
import type { LibraryRecord, ReadingCardRecord } from './ports'

const HOUR_MS = 3_600_000
const FRESH_MS = 7 * 24 * HOUR_MS
const MAX_REFRESH = 4

export function readingBookCard({
  title,
  coverUrl,
  authors,
  authorRefs,
  authorIds = authorRefs?.flatMap(({ id }) => (id ? [id] : [])) ?? [],
  firstPublishYear,
}: BookDetails): ReadingCard {
  return { kind: 'book', title, coverUrl, authors, authorRefs, authorIds, firstPublishYear }
}

export async function listReadingCards(deps: Deps, rows: LibraryRecord[]) {
  return listKeptReadingCards(
    deps,
    rows.filter(({ kind, savedAt }) => savedAt && (kind === 'book' || kind === 'novel')),
  )
}

export function listHeldReadingCards(deps: Deps, keys: string[]) {
  return listKeptReadingCards(
    deps,
    keys.map((mediaKey) => ({ mediaKey, kind: 'book' })),
    true,
  )
}

function cardDue(record: ReadingCardRecord | undefined, now: number, held: boolean) {
  return (
    !record ||
    (record.retryAt <= now &&
      (!record.card ||
        record.retryAt > 0 ||
        record.updatedAt <= now - FRESH_MS ||
        (held && record.card.kind === 'book' && !record.card.authorIds)))
  )
}

async function listKeptReadingCards(deps: Deps, titles: ReadingCardTitle[], held = false) {
  const kept = (await deps.readingCardsRepo?.list(titles.map(({ mediaKey }) => mediaKey))) ?? []
  const byKey = new Map(kept.map((record) => [record.mediaKey, record]))
  const now = Date.now()
  warmReadingCards(
    deps,
    titles.filter(({ mediaKey }) => cardDue(byKey.get(mediaKey), now, held)),
    held,
  )
  return byKey
}

type ReadingCardTitle = Pick<LibraryRecord, 'kind' | 'mediaKey'>

export function warmReadingCards(deps: Deps, rows: ReadingCardTitle[], held = false) {
  if (!deps.readingCardsRepo || !rows.length) return
  deps.defer?.(() => refreshReadingCards(deps, rows, held))
}

export async function fillSavedReadingCard(deps: Deps, row: LibraryRecord, preview?: ReadingPreview) {
  if (!row.savedAt || (row.kind !== 'book' && row.kind !== 'novel')) return undefined
  const now = Date.now()
  const title = preview?.title ?? row.mediaKey.split(':').at(-1) ?? row.mediaKey
  const coverUrl = preview?.coverUrl ?? null
  const novel = parseNovelMediaKey(row.mediaKey)
  const fallback: ReadingCard = novel
    ? { kind: 'novel', platform: novel.platform, title, coverUrl, author: '', status: null }
    : { kind: 'book', title, coverUrl, authors: [], firstPublishYear: null }
  await refreshReadingCards(deps, [row], false, fallback)
  const repo = deps.readingCardsRepo
  const [kept] = (await repo?.list([row.mediaKey])) ?? []
  if (kept?.card) return kept.card
  await repo?.save({ mediaKey: row.mediaKey, card: fallback, updatedAt: now, retryAt: now + HOUR_MS }, true)
  return fallback
}

export async function refreshReadingCards(
  deps: Deps,
  rows: ReadingCardTitle[],
  held = false,
  fallback?: ReadingCard,
): Promise<void> {
  const repo = deps.readingCardsRepo
  if (!repo || !rows.length) return
  const now = Date.now()
  if (await metadataCooldownUntil(deps, now)) return
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'reading-cards')
  if (!release) return
  try {
    const selected = rows.slice(0, MAX_REFRESH)
    const kept = new Map(
      (await repo.list(selected.map(({ mediaKey }) => mediaKey))).map((record) => [record.mediaKey, record]),
    )
    for (const { kind, mediaKey } of selected) {
      if (await metadataCooldownUntil(deps, Date.now())) break
      const previous = kept.get(mediaKey)
      if (!cardDue(previous, now, held)) continue
      let card: ReadingCard
      try {
        if (kind === 'book') {
          const book = await getBook(deps, mediaKey)
          if (book.degraded) throw new Error('Incomplete AirMeta book record')
          card = readingBookCard(book)
        } else {
          const { title, coverUrl, author, platform, status, attributionUrl } = await getNovel(deps, mediaKey)
          card = { kind: 'novel', title, coverUrl, author, platform, status, attributionUrl }
        }
      } catch (error) {
        const busy = await noteMetadataBusy(deps, error, Date.now())
        await repo.save(
          {
            mediaKey,
            card: previous?.card ?? fallback ?? null,
            updatedAt: previous?.updatedAt ?? now,
            retryAt: now + HOUR_MS,
          },
          !held,
        )
        if (busy) break
        continue
      }
      await repo.save({ mediaKey, card, updatedAt: now, retryAt: 0 }, !held)
    }
  } finally {
    await release()
  }
}
