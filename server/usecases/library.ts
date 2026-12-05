import { type LibraryResourceIdentity, toLibraryResource } from '@server/domain/library-resource'
import { planSaveTransition, planWatchedTransition } from '@server/domain/library-state'
import { planMarkPlayed, reconcileWatched, seriesPlayedMark } from '@server/domain/play-state'
import type {
  LibraryMediaInput,
  LibraryMediaItem,
  LibraryMediaPage,
  LibraryPageInput,
  LibraryResourceInput,
  LibraryStateItem,
  MediaSearchItem,
} from '@shared/types'
import { listLibraryBooks } from './book-files'
import type { Deps } from './deps'
import type { LibraryRecord, TmdbTitleRef } from './ports'
import { listReadingCards, warmReadingCards } from './reading-cards'
import { listTitleSummaries, summaryValue, warmTitleSummaries } from './title-summaries'

export async function listLibrary(
  deps: Deps,
  userId: string,
  input: LibraryPageInput & { language?: string },
): Promise<LibraryMediaPage> {
  if (input.kind === 'music' || input.kind === 'book' || input.kind === 'novel') {
    return {
      items: [],
      page: Math.max(1, input.page),
      pageSize: Math.min(100, Math.max(1, input.pageSize)),
      totalResults: 0,
      totalPages: 1,
    }
  }

  const page = Math.max(1, input.page)
  const pageSize = Math.min(100, Math.max(1, input.pageSize))
  await syncWatchedFromPlayback(deps, userId)

  const { rows, total } = await deps.libraryRepo.listPage(userId, input, page, pageSize)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const summaries = await listTitleSummaries(deps, rows.map(titleRef), { userId, language: input.language })
  const items = rows.map((row): LibraryMediaItem => {
    const summary = summaryValue(summaries.get(row.mediaKey)) ?? placeholder(titleRef(row))
    return {
      mediaKey: row.mediaKey,
      libraryItemId: row.id,
      savedAt: row.savedAt,
      watchedAt: row.watchedAt,
      updatedAt: row.updatedAt,
      ...summary,
    }
  })
  return {
    items,
    page,
    pageSize,
    totalResults: total,
    totalPages,
  }
}

export async function listLibraryStates(deps: Deps, userId: string): Promise<LibraryStateItem[]> {
  await syncWatchedFromPlayback(deps, userId)
  const rows = await deps.libraryRepo.listAll(userId)
  const [cards, heldBooks] = await Promise.all([
    listReadingCards(deps, rows),
    rows.some(({ kind, savedAt }) => kind === 'book' && savedAt) ? listLibraryBooks(deps, userId) : [],
  ])
  const heldByKey = new Map(heldBooks.map((book) => [book.mediaKey, book]))
  return rows.map((row) => ({
    mediaKey: row.mediaKey,
    id: row.tmdbId,
    kind: row.kind,
    savedAt: row.savedAt,
    watchedAt: row.watchedAt,
    updatedAt: row.updatedAt,
    readingCard: cards.get(row.mediaKey)?.card ?? undefined,
    heldBook: row.kind === 'book' ? heldByKey.get(row.mediaKey) : undefined,
  }))
}

export async function saveLibraryState(
  deps: Deps,
  userId: string,
  input: LibraryMediaInput | LibraryResourceInput,
  savedAt?: string,
  options: WarmOptions = {},
): Promise<LibraryRecord> {
  const now = new Date().toISOString()
  const resource = toLibraryResource(input)
  const key = resource.mediaKey
  const existing = await deps.libraryRepo.get(userId, key)
  const plan = planSaveTransition(existing, savedAt ?? now)

  if (plan.action === 'update') {
    const updated = await deps.libraryRepo.setStates(userId, key, {
      savedAt: plan.savedAt,
      watchedAt: plan.watchedAt,
      updatedAt: now,
    })
    if (!updated && !existing) throw new Error(`Library item disappeared during update: ${key}`)
    const row = updated ?? (existing as LibraryRecord)
    warmLibraryTitle(deps, userId, row, options)
    return row
  }

  const record: LibraryRecord = {
    id: crypto.randomUUID(),
    userId,
    mediaKey: key,
    kind: resource.kind,
    tmdbId: resource.tmdbId,
    savedAt: plan.savedAt,
    watchedAt: plan.watchedAt,
    createdAt: now,
    updatedAt: now,
  }

  await deps.libraryRepo.insert(record)
  warmLibraryTitle(deps, userId, record, options)
  return record
}

/** Removes the save mark; a watched title becomes unwatched for Jellyfin clients too. */
export async function deleteLibraryState(deps: Deps, userId: string, input: LibraryResourceInput): Promise<boolean> {
  const resource = toLibraryResource(input)
  const existing = await deps.libraryRepo.get(userId, resource.mediaKey)
  const deleted = await deps.libraryRepo.delete(userId, resource.mediaKey)
  if (deleted && (resource.kind === 'book' || resource.kind === 'novel')) {
    await deps.readingCardsRepo?.deleteUnsaved(resource.mediaKey, Date.now())
  }
  if (existing?.watchedAt && resource.tmdbId && (resource.kind === 'movie' || resource.kind === 'tv')) {
    await markTitlePlayed(deps, userId, resource.kind, resource.tmdbId, false, new Date().toISOString())
  }
  return deleted
}

/**
 * Marks a title watched or not on the web. The mark is written to the media server's play state
 * too, so Jellyfin clients show the same (IA G20).
 */
export async function setWatchedState(
  deps: Deps,
  userId: string,
  input: LibraryMediaInput | LibraryResourceInput,
  watched: boolean,
  watchedAt?: string,
  options: WarmOptions = {},
): Promise<LibraryRecord | null> {
  const now = new Date().toISOString()
  const resource = toLibraryResource(input)
  const record = await writeWatched(deps, userId, resource, watched, watchedAt ?? now, now)
  if (resource.kind === 'movie' || resource.kind === 'tv') {
    if (resource.tmdbId) await markTitlePlayed(deps, userId, resource.kind, resource.tmdbId, watched, now)
  }
  if (record) warmLibraryTitle(deps, userId, record, options)
  return record
}

/**
 * Brings the library's watched marks in line with the media server's play state, for titles a
 * player finished or a Jellyfin client marked since the library last changed. The newer side wins
 * (domain/play-state.ts `reconcileWatched`).
 */
export async function syncWatchedFromPlayback(deps: Deps, userId: string): Promise<void> {
  const titles = await deps.playStateRepo.listTitleMarks(userId)
  if (titles.length === 0) return
  const library = new Map((await deps.libraryRepo.listAll(userId)).map((row) => [row.mediaKey, row]))
  const now = new Date().toISOString()
  for (const title of titles) {
    const mark = title.kind === 'movie' ? title.mark : seriesPlayedMark(title.mark, title.episodes, title.episodeCount)
    const resource = toLibraryResource({ kind: title.kind, id: title.tmdbId })
    const change = reconcileWatched(library.get(resource.mediaKey) ?? null, mark)
    if (!change || !mark) continue
    await writeWatched(deps, userId, resource, change === 'watch', mark.updatedAt, now)
  }
}

/** Writes a watched mark to the media server's play state: the film, or the series and its episodes. */
async function markTitlePlayed(
  deps: Deps,
  userId: string,
  kind: 'movie' | 'tv',
  tmdbId: number,
  played: boolean,
  now: string,
): Promise<void> {
  const itemIds = await deps.playStateRepo.listTitleItemIds(kind, tmdbId)
  if (itemIds.length === 0) return
  const existing = new Map((await deps.playStateRepo.listStates(userId, itemIds)).map((state) => [state.itemId, state]))
  // Unmarking leaves alone what was never marked, as Jellyfin does.
  const states = itemIds
    .filter((itemId) => played || existing.get(itemId)?.isPlayed)
    .map((itemId) => {
      const before = existing.get(itemId) ?? null
      return {
        itemId,
        ...planMarkPlayed(before, played),
        lastPlayedAt: played ? now : (before?.lastPlayedAt ?? null),
        updatedAt: now,
      }
    })
  await deps.playStateRepo.saveStates(userId, states)
}

/** Writes the library's own watched mark, leaving the play state alone. */
async function writeWatched(
  deps: Deps,
  userId: string,
  resource: LibraryResourceIdentity,
  watched: boolean,
  watchedAt: string,
  now: string,
): Promise<LibraryRecord | null> {
  const key = resource.mediaKey
  const existing = await deps.libraryRepo.get(userId, key)
  const plan = planWatchedTransition(existing, watched, watchedAt)

  if (plan.action === 'none') return null

  if (plan.action === 'delete') {
    await deps.libraryRepo.delete(userId, key)
    return null
  }

  if (plan.action === 'update') {
    return deps.libraryRepo.setStates(userId, key, {
      savedAt: plan.savedAt,
      watchedAt: plan.watchedAt,
      updatedAt: now,
    })
  }

  const record: LibraryRecord = {
    id: crypto.randomUUID(),
    userId,
    mediaKey: key,
    kind: resource.kind,
    tmdbId: resource.tmdbId,
    savedAt: plan.savedAt,
    watchedAt: plan.watchedAt,
    createdAt: now,
    updatedAt: now,
  }

  await deps.libraryRepo.insert(record)
  return record
}

function placeholder({ kind, tmdbId }: TmdbTitleRef): MediaSearchItem {
  return {
    id: tmdbId,
    kind,
    title: String(tmdbId),
    originalTitle: String(tmdbId),
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: null,
    rating: null,
    genres: [],
  }
}

function titleRef(row: LibraryRecord): TmdbTitleRef {
  if ((row.kind !== 'movie' && row.kind !== 'tv') || !row.tmdbId) {
    throw new Error(`Invalid TMDB library item: ${row.mediaKey}`)
  }
  return { kind: row.kind, tmdbId: row.tmdbId }
}

type WarmOptions = { language?: string; prefetch?: false; fillReadingCard?: false }

function warmLibraryTitle(deps: Deps, userId: string, row: LibraryRecord, options: WarmOptions) {
  if (options.fillReadingCard !== false && row.savedAt && (row.kind === 'book' || row.kind === 'novel')) {
    warmReadingCards(deps, [row])
  }
  if (options.prefetch !== false && (row.kind === 'movie' || row.kind === 'tv') && row.tmdbId) {
    warmTitleSummaries(deps, [titleRef(row)], { userId, language: options.language })
  }
}
