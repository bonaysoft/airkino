// A member's Saved and Watched: Jellyfin's Favorite and Played on the work's item (ADR 0024), so a
// Jellyfin client and the web show one state with nothing to reconcile. A work the library does
// not hold is marked on a virtual item, which becomes held when a file for it is filed.

import { type LibraryResourceIdentity, toLibraryResource } from '@server/domain/library-resource'
import { planMarkPlayed } from '@server/domain/play-state'
import type { TmdbTitleRef } from '@server/modules/metadata'
import { parseMusicBrainzMediaKey } from '@shared/media-key'
import type {
  BookAuthorRef,
  LibraryFilterKind,
  LibraryKind,
  LibraryMediaInput,
  LibraryMediaItem,
  LibraryMediaPage,
  LibraryPageInput,
  LibraryResourceInput,
  LibraryStateItem,
  ReadingCard,
  ReadingPreview,
} from '@shared/types'
import type { MarkedWorkType } from '../domain/item-keys'
import type { MarkedWork } from '../ports'
import { listLibraryBooks } from './book-files'
import type { LibraryDeps } from './deps'
import { refreshTitleSoon } from './item-refresh'
import { type ItemOfOptions, kindOfItem } from './kinds'
import { imageUrl, mediaCard } from './title-cards'

/** A member's marks on one work. */
export interface LibraryState {
  mediaKey: string
  kind: LibraryKind
  tmdbId: number | null
  savedAt: string | null
  watchedAt: string | null
  updatedAt: string
}

const TYPES_OF_KIND: Record<LibraryFilterKind, MarkedWorkType[]> = {
  all: ['Movie', 'Series'],
  movie: ['Movie'],
  tv: ['Series'],
  music: ['MusicAlbum'],
  book: ['Book'],
}

const KIND_OF_TYPE: Record<MarkedWorkType, LibraryKind> = {
  Movie: 'movie',
  Series: 'tv',
  MusicAlbum: 'music',
  Book: 'book',
}

/**
 * One kind's Saved: the works the member marked, each with its item's card. It reads D1 alone,
 * so it calls no outside source per entry and shows while AirMeta is away.
 */
export async function listLibrary(
  deps: LibraryDeps,
  userId: string,
  input: LibraryPageInput & { language?: string },
): Promise<LibraryMediaPage> {
  const page = Math.max(1, input.page)
  const pageSize = Math.min(100, Math.max(1, input.pageSize))
  const { rows, total } = await deps.memberStateRepo.listMarked(
    userId,
    {
      types: TYPES_OF_KIND[input.kind ?? 'all'],
      status: input.status ?? 'all',
      onlyHeld: input.onlyInLibrary,
      orderBy: input.orderBy,
    },
    { offset: (page - 1) * pageSize, limit: pageSize },
  )
  const items = rows.map((row): LibraryMediaItem => {
    const marks = toMarks(row)
    const [title] = titleRef(row)
    if (title) return { ...titleCard(row, title), ...marks }
    return {
      kind: KIND_OF_TYPE[row.type] as 'music' | 'book',
      title: row.title,
      creators: row.creators,
      coverUrl: imageUrl(row.posterPath, 'w342'),
      releaseYear: row.year === null ? null : String(row.year),
      ...marks,
    }
  })
  return {
    items,
    page,
    pageSize,
    totalResults: total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  }
}

/** Every work the member marked, of every kind, for the pages that show a work's marks. */
export async function listLibraryStates(deps: LibraryDeps, userId: string): Promise<LibraryStateItem[]> {
  const { rows } = await deps.memberStateRepo.listMarked(
    userId,
    { types: ['Movie', 'Series', 'MusicAlbum', 'Book'], status: 'all' },
    null,
  )
  const hasBooks = rows.some((row) => row.type === 'Book' && row.favoritedAt !== null)
  const heldBooks = hasBooks ? await listLibraryBooks(deps, userId) : []
  const heldByKey = new Map(heldBooks.map((book) => [book.mediaKey, book]))
  return rows.map((row) => {
    const { tmdbId, ...state } = toState(row)
    const saved = row.type === 'Book' && row.favoritedAt !== null
    return {
      ...state,
      id: tmdbId,
      readingCard: saved ? readingCard(row) : undefined,
      heldBook: state.kind === 'book' ? heldByKey.get(state.mediaKey) : undefined,
    }
  })
}

/** A saved book's card on the shelves, from its item's. */
export function readingCard(book: {
  title: string
  year: number | null
  details: { creators?: string[]; authorRefs?: BookAuthorRef[]; posterPath?: string }
}): ReadingCard {
  const authorRefs = book.details.authorRefs
  return {
    kind: 'book',
    title: book.title,
    coverUrl: imageUrl(book.details.posterPath ?? null, 'w342'),
    authors: book.details.creators ?? [],
    ...(authorRefs ? { authorRefs, authorIds: authorRefs.flatMap(({ id }) => (id ? [id] : [])) } : {}),
    firstPublishYear: book.year,
  }
}

/** The card a book's item keeps, for the page that just saved it; undefined for another kind. */
export async function savedReadingCard(deps: LibraryDeps, state: LibraryState): Promise<ReadingCard | undefined> {
  if (state.kind !== 'book' || !state.savedAt) return undefined
  const card = (await deps.itemCards.bookCards([state.mediaKey])).get(state.mediaKey)
  return card ? readingCard(card) : undefined
}

type MarkOptions = {
  language?: string
  /** An album's or a song's details already read, so marking it reads them no more. */
  read?: ItemOfOptions['read']
  prefetch?: false
  /** What the work's page showed, for a book the catalog does not know yet. */
  readingPreview?: ReadingPreview
}

/** Saves a work: a Favorite on its item, which a work saved before keeps from then. */
export async function saveLibraryState(
  deps: LibraryDeps,
  userId: string,
  input: LibraryMediaInput | LibraryResourceInput,
  savedAt?: string,
  options: MarkOptions = {},
): Promise<LibraryState> {
  const resource = toLibraryResource(input)
  const itemId = await workItem(deps, resource, options)
  const now = Date.now()
  if (isSongKey(resource.mediaKey)) return likeSong(deps, userId, resource, itemId, now)
  const mark = (await deps.memberStateRepo.marksOf(userId, [itemId])).get(itemId)
  if (!mark?.favoritedAt) {
    await deps.memberStateRepo.setFavorite(userId, itemId, savedAt ? Date.parse(savedAt) : now, now)
  }
  const state = (await stateOf(deps, userId, resource, itemId)) as LibraryState
  warmLibraryTitle(deps, state, options)
  return state
}

/** Unsaves a work and clears its watched mark, for Jellyfin clients too; false when it had neither. */
export async function deleteLibraryState(
  deps: LibraryDeps,
  userId: string,
  input: LibraryResourceInput,
): Promise<boolean> {
  const resource = toLibraryResource(input)
  const itemId = await findWorkItem(deps, resource)
  if (!itemId) return false
  if (isSongKey(resource.mediaKey)) {
    const liked = await deps.songListsRepo.likedSongs(userId)
    return deps.songListsRepo.remove(liked.id, itemId)
  }
  const mark = (await deps.memberStateRepo.marksOf(userId, [itemId])).get(itemId)
  if (!mark) return false
  const now = Date.now()
  if (mark.favoritedAt) await deps.memberStateRepo.setFavorite(userId, itemId, null, now)
  if (mark.playedAt) await markPlayed(deps, userId, resource, itemId, false, now)
  return true
}

/**
 * Marks a work watched (read, for a book) or not on the web: Played on its item, and for a series
 * on each of its episodes, as Jellyfin marks them. Returns null when the work keeps no mark.
 */
export async function setWatchedState(
  deps: LibraryDeps,
  userId: string,
  input: LibraryMediaInput | LibraryResourceInput,
  watched: boolean,
  watchedAt?: string,
  options: MarkOptions = {},
): Promise<LibraryState | null> {
  const resource = toLibraryResource(input)
  const itemId = watched ? await workItem(deps, resource, options) : await findWorkItem(deps, resource)
  if (!itemId) return null
  await markPlayed(deps, userId, resource, itemId, watched, watchedAt ? Date.parse(watchedAt) : Date.now())
  const state = await stateOf(deps, userId, resource, itemId)
  if (state) warmLibraryTitle(deps, state, options)
  return state
}

/** Writes Played: the work's item, and a series' episodes. Unmarking leaves alone what was never marked. */
async function markPlayed(
  deps: LibraryDeps,
  userId: string,
  resource: LibraryResourceIdentity,
  itemId: string,
  played: boolean,
  at: number,
): Promise<void> {
  const itemIds =
    resource.kind === 'tv' && resource.tmdbId
      ? [itemId, ...(await deps.playStateRepo.listTitleItemIds('tv', resource.tmdbId)).filter((id) => id !== itemId)]
      : [itemId]
  const existing = new Map((await deps.playStateRepo.listStates(userId, itemIds)).map((state) => [state.itemId, state]))
  const time = new Date(at).toISOString()
  const states = itemIds
    .filter((id) => played || existing.get(id)?.isPlayed)
    .map((id) => {
      const before = existing.get(id) ?? null
      return {
        itemId: id,
        ...planMarkPlayed(before, played),
        lastPlayedAt: played ? time : (before?.lastPlayedAt ?? null),
        updatedAt: time,
      }
    })
  await deps.playStateRepo.saveStates(userId, states)
}

/** The kind a work's media key belongs to. */
function kindOf(deps: LibraryDeps, mediaKey: string) {
  const kind = kindOfItem(deps.mediaKinds.library, mediaKey)
  if (!kind) throw new Error(`No media kind marks ${mediaKey}`)
  return kind
}

/** The work's item, made virtual with its card when the catalog does not know it. */
function workItem(deps: LibraryDeps, resource: LibraryResourceIdentity, options: MarkOptions): Promise<string> {
  const preview = options.readingPreview
  const card = preview
    ? { title: preview.title, details: preview.coverUrl ? { posterPath: preview.coverUrl } : {} }
    : undefined
  return kindOf(deps, resource.mediaKey).itemOf(deps, resource.mediaKey, { card, read: options.read })
}

/** A MusicBrainz song: saving it likes it, an entry of the member's liked songs. */
function isSongKey(mediaKey: string): boolean {
  return parseMusicBrainzMediaKey(mediaKey)?.resourceType === 'recording'
}

async function likeSong(
  deps: LibraryDeps,
  userId: string,
  resource: LibraryResourceIdentity,
  itemId: string,
  now: number,
): Promise<LibraryState> {
  const liked = await deps.songListsRepo.likedSongs(userId)
  await deps.songListsRepo.add(liked.id, itemId)
  const at = new Date(now).toISOString()
  return { mediaKey: resource.mediaKey, kind: resource.kind, tmdbId: null, savedAt: at, watchedAt: null, updatedAt: at }
}

/** The work's item when the catalog knows it. */
function findWorkItem(deps: LibraryDeps, resource: LibraryResourceIdentity): Promise<string | null> {
  const key = kindOf(deps, resource.mediaKey).itemKey(resource.mediaKey)
  return key ? deps.libraryCatalog.find(key) : Promise.resolve(null)
}

async function stateOf(
  deps: LibraryDeps,
  userId: string,
  resource: LibraryResourceIdentity,
  itemId: string,
): Promise<LibraryState | null> {
  const mark = (await deps.memberStateRepo.marksOf(userId, [itemId])).get(itemId)
  if (!mark) return null
  return {
    mediaKey: resource.mediaKey,
    kind: resource.kind,
    tmdbId: resource.tmdbId,
    savedAt: iso(mark.favoritedAt),
    watchedAt: iso(mark.playedAt),
    updatedAt: new Date(mark.updatedAt).toISOString(),
  }
}

function toState(row: MarkedWork): LibraryState {
  return {
    mediaKey: row.mediaKey,
    kind: KIND_OF_TYPE[row.type],
    tmdbId: row.tmdbId,
    savedAt: iso(row.favoritedAt),
    watchedAt: iso(row.playedAt),
    updatedAt: new Date(row.updatedAt).toISOString(),
  }
}

function toMarks(row: MarkedWork) {
  return {
    mediaKey: row.mediaKey,
    libraryItemId: row.itemId,
    savedAt: iso(row.favoritedAt),
    watchedAt: iso(row.playedAt),
    updatedAt: new Date(row.updatedAt).toISOString(),
    held: row.held,
  }
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}

function titleRef(row: MarkedWork): TmdbTitleRef[] {
  if (row.tmdbId === null) return []
  if (row.type === 'Movie') return [{ kind: 'movie', tmdbId: row.tmdbId }]
  if (row.type === 'Series') return [{ kind: 'tv', tmdbId: row.tmdbId }]
  return []
}

/** A film's or series' card, from its item's. */
function titleCard(row: MarkedWork, title: TmdbTitleRef) {
  return mediaCard({
    itemId: row.itemId,
    kind: title.kind,
    tmdbId: title.tmdbId,
    title: row.title,
    year: row.year,
    premiereDate: null,
    communityRating: row.communityRating,
    details: row.details,
    held: row.held,
  })
}

/** A series a member just marked has its episodes read for the calendar. */
function warmLibraryTitle(deps: LibraryDeps, state: LibraryState, options: MarkOptions) {
  if (options.prefetch !== false && state.kind === 'tv') refreshTitleSoon(deps, state.mediaKey)
}
