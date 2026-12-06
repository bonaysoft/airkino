// What each source of a subscription lists now (ADR 0024): an artist's albums and EPs, an
// author's books, a series' aired seasons, an outside list's films and series, a connected
// account's titles, a synced playlist's songs. A source only reads; subscription-check.ts decides
// what to mark, tell of or request. Each work is put in the catalog from what the source read,
// without reading its card again.

import type { Env } from '@server/env'
import {
  albumKey,
  artistKey,
  bookKey,
  type CatalogCard,
  type CatalogKey,
  movieKey,
  PROVIDERS,
  seriesKey,
} from '@server/modules/library'
import { resolveMusicTargets, resolveSourceTarget, type TmdbTitleRef } from '@server/modules/metadata'
import type { RequestTarget } from '@server/modules/requests'
import { bookAuthorIdFromKey } from '@shared/book-address'
import {
  buildTmdbMediaKey,
  parseMusicBrainzArtistKey,
  parseMusicBrainzMediaKey,
  parseTmdbMediaKey,
} from '@shared/media-key'
import { isStudioAlbumOrEp } from '@shared/music-releases'
import type { ImportListFrequency, ImportListProvider, SubscriptionSource } from '@shared/types/subscriptions'
import type { ImportedStatus } from '../domain/imports'
import type { ImportListEntry, SubscriptionRecord } from '../ports'
import { readAuthorWorks } from './author-follows'
import type { Deps } from './deps'
import { airedSeasons, readSeries } from './subscriptions'
import { readTraktTitles } from './trakt'

/** How often a followed artist, author or series is read. */
export const SUBSCRIPTION_CHECK_MS = 24 * 60 * 60 * 1000
/** A subscription with more works to request than one check makes continues this soon. */
export const CONTINUE_MS = 30 * 60 * 1000

/** A work a source lists now. */
export interface SubscribedWork {
  /** Its item in the catalog. */
  itemId: string
  /** How a message about it shows it. */
  title: string
  /** A series' season. */
  seasonNumber: number | null
  /** What requesting it asks for; null for a work that cannot be requested (a song not matched yet). */
  request: RequestTarget | null
  /** The items that, held, mean it need not be requested; the requested item by default. */
  heldKeys?: CatalogKey[]
  /** How the source marks it on the member's list (a list's saved and watched titles); null when it marks nothing. */
  mark: { status: ImportedStatus; resource: { mediaKey: string; kind: 'movie' | 'tv' } } | null
  /** When the source says it was marked, which chooses what of a long backlog is requested. */
  at: string | null
  /** Whether it is new to the subscription: what came out since it began. */
  isNew(subscription: SubscriptionRecord): boolean
}

/** What a source lists now. */
export interface SourceRead {
  works: SubscribedWork[]
  /** Whether every work it lists was read; only then are works it no longer lists forgotten. */
  complete: boolean
  /** Entries no work could be found for. */
  unmatched: number
  /** Films AirMeta is still matching, or could not be asked about. */
  pending?: number
  /** Its name as read now, when it has one (a list's). */
  title?: string
}

/** One kind of source: how it is read, and the few ways its works are taken. */
export interface SubscriptionSourceReader {
  /** The works it lists now, read once for all these subscriptions to it; null when it cannot be read now. */
  read(deps: Deps, env: Env | null, subscriptions: SubscriptionRecord[], now: number): Promise<SourceRead | null>
  /** How many requests one check makes; the rest continue at a later check. */
  requestsPerCheck: number
  /** A first check requests a long backlog by its recent marks only (chooseImportRequests). */
  requestsRecentBacklog: boolean
  /** Works it no longer lists are forgotten, so one listed again is new again. */
  forgetsDropped: boolean
  /** It tells the member of each new work it requested (an author's new book). */
  tellsOfRequests: boolean
  /** When it is read next, by the scheduled check; null when its connector's sync reads it. */
  nextCheckAt(subscription: SubscriptionRecord, now: number, more: boolean): number | null
}

/** How many songs one check of a playlist requests (each looks its album up on MusicBrainz). */
export const SONGS_REQUESTED_PER_CHECK = 50
/** How many works one check of a follow requests. */
const REQUESTS_PER_FOLLOW_CHECK = 20

const FREQUENCY_MS: Record<ImportListFrequency, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
}

/** A follow is read once a day, sooner while it has works left to request. */
const followTiming = (_subscription: SubscriptionRecord, now: number, more: boolean) =>
  more ? now + CONTINUE_MS : now + SUBSCRIPTION_CHECK_MS

const follow = {
  requestsPerCheck: REQUESTS_PER_FOLLOW_CHECK,
  requestsRecentBacklog: false,
  forgetsDropped: false,
  nextCheckAt: followTiming,
} as const

/** An outside list or a connected account: titles saved or watched, a long backlog requested by its recent marks. */
const titles = {
  requestsPerCheck: Number.POSITIVE_INFINITY,
  requestsRecentBacklog: true,
  forgetsDropped: true,
  tellsOfRequests: false,
} as const

export const SUBSCRIPTION_SOURCE_READERS: Record<SubscriptionSource, SubscriptionSourceReader> = {
  artist: { ...follow, tellsOfRequests: false, read: readArtist },
  author: { ...follow, tellsOfRequests: true, read: readAuthor },
  series: { ...follow, tellsOfRequests: false, read: readSeriesSeasons },
  list: {
    ...titles,
    read: (deps, _env, [subscription]) => (subscription ? readList(deps, subscription) : Promise.resolve(null)),
    nextCheckAt: (subscription, now) => now + FREQUENCY_MS[subscription.frequency ?? 'daily'],
  },
  account: {
    ...titles,
    read: (deps, env, [subscription]) => (subscription ? readAccount(deps, env, subscription) : Promise.resolve(null)),
    // Read when its connector syncs.
    nextCheckAt: () => null,
  },
  playlist: {
    requestsPerCheck: SONGS_REQUESTED_PER_CHECK,
    requestsRecentBacklog: false,
    forgetsDropped: false,
    tellsOfRequests: false,
    read: (deps, _env, [subscription]) => (subscription ? readPlaylist(deps, subscription) : Promise.resolve(null)),
    // Read after each sync of its connector and each matching run.
    nextCheckAt: () => null,
  },
}

// ─── Follows ─────────────────────────────────────────────────────────────────

/**
 * An artist's own studio albums and EPs, never singles, live albums, compilations or the releases
 * another artist leads. One out from the day of the follow is new.
 */
async function readArtist(deps: Deps, _env: Env | null, subscriptions: SubscriptionRecord[]): Promise<SourceRead> {
  const [first] = subscriptions
  const artistMbid = first ? parseMusicBrainzArtistKey(first.sourceKey) : null
  if (!first || !artistMbid) return { works: [], complete: true, unmatched: 0 }
  const artist = await deps.musicProvider.artist(await resolveMusicTargets(deps), first.sourceKey)
  const works: SubscribedWork[] = []
  for (const album of artist.albums.filter(isStudioAlbumOrEp)) {
    const mbid = parseMusicBrainzMediaKey(album.mediaKey)?.mbid
    if (!mbid) continue
    const imageUrl = album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl ?? null
    const card: CatalogCard = {
      title: album.title,
      ...(Number(album.releaseYear) > 0 ? { year: Number(album.releaseYear) } : {}),
      ...(album.firstReleaseDate ? { premiereDate: album.firstReleaseDate } : {}),
      details: { creators: [artist.name], ...(imageUrl ? { posterPath: imageUrl } : {}) },
    }
    const itemId = await itemFor(deps, albumKey(mbid), () =>
      deps.libraryCatalog.describe({
        collection: 'music',
        items: [
          { key: artistKey(artistMbid), card: { title: artist.name } },
          { key: albumKey(mbid), card },
        ],
      }),
    )
    works.push({
      itemId,
      title: album.title,
      seasonNumber: null,
      request: { mediaKey: album.mediaKey },
      mark: null,
      at: album.firstReleaseDate ?? null,
      isNew: (subscription) =>
        Boolean(album.firstReleaseDate && album.firstReleaseDate >= isoDate(subscription.createdAt)),
    })
  }
  return { works, complete: true, unmatched: 0 }
}

/**
 * An author's works, newest first. A work first published in the year of the follow or later
 * that was not out at its first check is new; every one is read for a follow that takes every book.
 */
async function readAuthor(
  deps: Deps,
  _env: Env | null,
  subscriptions: SubscriptionRecord[],
): Promise<SourceRead | null> {
  const [first] = subscriptions
  const authorId = first ? bookAuthorIdFromKey(first.sourceKey) : null
  if (!authorId) return { works: [], complete: true, unmatched: 0 }
  const every = subscriptions.some((subscription) => subscription.action === 'request' && subscription.scope === 'all')
  // Null while Douban Book is off for a Douban author.
  const books = await readAuthorWorks(deps, authorId, every ? 'all' : 'new')
  if (!books) return null
  const works: SubscribedWork[] = []
  for (const book of books) {
    const ebook = bookKey(book.mediaKey, 'ebook')
    const audiobook = bookKey(book.mediaKey, 'audiobook')
    if (!ebook || !audiobook) continue
    const card: CatalogCard = {
      title: book.title,
      ...(book.firstPublishYear ? { year: book.firstPublishYear } : {}),
      details: { creators: book.authors, ...(book.coverUrl ? { posterPath: book.coverUrl } : {}) },
    }
    works.push({
      itemId: await deps.mediaKinds.book.library.itemOf(deps, book.mediaKey, { card }),
      title: book.title,
      seasonNumber: null,
      // A book is asked for whole; held in either format, it is not asked for again.
      request: { mediaKey: book.mediaKey },
      heldKeys: [ebook, audiobook],
      mark: null,
      at: null,
      isNew: (subscription) =>
        subscription.checkedAt !== null &&
        book.firstPublishYear !== null &&
        book.firstPublishYear >= new Date(subscription.createdAt).getUTCFullYear(),
    })
  }
  return { works, complete: true, unmatched: 0 }
}

/** A series' seasons (specials aside) that have begun airing; one that began after the follow is new. */
async function readSeriesSeasons(
  deps: Deps,
  _env: Env | null,
  subscriptions: SubscriptionRecord[],
  now: number,
): Promise<SourceRead> {
  const [first] = subscriptions
  const tmdb = first ? parseTmdbMediaKey(first.sourceKey) : null
  if (!first || tmdb?.kind !== 'tv') return { works: [], complete: true, unmatched: 0 }
  const series = await readSeries(deps, first.sourceKey)
  const aired = new Set(airedSeasons(series.seasons, now))
  const works: SubscribedWork[] = []
  for (const season of series.seasons) {
    if (!aired.has(season.seasonNumber)) continue
    const key: CatalogKey = {
      type: 'Season',
      series: { provider: PROVIDERS.tmdbTv, externalId: String(tmdb.tmdbId) },
      seasonNumber: season.seasonNumber,
    }
    const card: CatalogCard = {
      title: season.title || `Season ${season.seasonNumber}`,
      ...(season.airDate ? { premiereDate: season.airDate, year: Number(season.airDate.slice(0, 4)) } : {}),
      ...(season.posterUrl ? { details: { posterPath: season.posterUrl } } : {}),
    }
    const itemId = await itemFor(deps, key, () =>
      deps.libraryCatalog.describe({
        collection: 'tvshows',
        items: [
          { key: seriesKey(tmdb.tmdbId), card: { title: series.display.title } },
          { key, indexNumber: season.seasonNumber, card },
        ],
      }),
    )
    const airDate = season.airDate
    works.push({
      itemId,
      title: series.display.title,
      seasonNumber: season.seasonNumber,
      request: { mediaKey: first.sourceKey, seasonNumber: season.seasonNumber },
      mark: null,
      at: airDate,
      isNew: (subscription) => airDate !== null && airDate > isoDate(subscription.createdAt),
    })
  }
  return { works, complete: true, unmatched: 0 }
}

// ─── Lists and connected accounts ───────────────────────────────────────────

/** A film or series a list or an account lists, by TMDB id. */
export interface ListedTitle extends TmdbTitleRef {
  status: ImportedStatus
  /** When the source says it was added or watched. */
  at: string | null
}

/** A public list on Letterboxd, TMDB or MDBList: its films and series, saved. */
async function readList(deps: Deps, subscription: SubscriptionRecord): Promise<SourceRead> {
  const ref = parseListKey(subscription.sourceKey)
  if (!ref) throw new Error('This list cannot be read.')
  const fetched = await fetchList(deps, ref.provider, ref.externalId)
  const slugs = fetched.entries.flatMap((entry) => (entry.type === 'letterboxd' ? [entry.slug] : []))
  const matched = await matchFilms(
    deps,
    slugs.map((id) => ({ source: 'letterboxd', id })),
  )
  const listed: ListedTitle[] = []
  for (const entry of fetched.entries) {
    if (entry.type === 'tmdb') listed.push({ kind: entry.kind, tmdbId: entry.tmdbId, status: 'saved', at: null })
    else {
      const title = matched.get(`letterboxd:${entry.slug}`)
      if (title) listed.push({ ...title, status: 'saved', at: null })
    }
  }
  return {
    ...(await titleWorks(deps, listed)),
    complete: matched.pending === 0,
    unmatched: matched.unmatched,
    pending: matched.pending,
    title: fetched.title || undefined,
  }
}

async function fetchList(
  deps: Deps,
  provider: ImportListProvider,
  externalId: string,
): Promise<{ title: string; entries: ImportListEntry[] }> {
  if (provider !== 'tmdb') return deps.importListFetcher.fetch(provider, externalId)
  const found = await deps.mediaProvider.list(await resolveSourceTarget(deps, 'tmdb'), externalId)
  if (!found) throw new Error('The list was not found. Is it public?')
  return { title: found.name, entries: found.items.map((item) => ({ type: 'tmdb', ...item })) }
}

/** A list subscription's key: `<provider>:<id on the site>`. */
export function listKey(provider: ImportListProvider, externalId: string): string {
  return `${provider}:${externalId}`
}

export function parseListKey(key: string): { provider: ImportListProvider; externalId: string } | null {
  const at = key.indexOf(':')
  const provider = key.slice(0, at)
  if (at < 0 || (provider !== 'letterboxd' && provider !== 'tmdb' && provider !== 'mdblist')) return null
  return { provider, externalId: key.slice(at + 1) }
}

/** A connected account's titles: Douban's wish and collect lists, or Trakt's watchlist, lists and history. */
async function readAccount(deps: Deps, env: Env | null, subscription: SubscriptionRecord): Promise<SourceRead> {
  const connector = subscription.connectorId
    ? await deps.connectorsRepo.get(subscription.userId, subscription.connectorId)
    : null
  if (!connector) throw new Error('Connector was not found.')
  if (connector.kind === 'trakt') {
    if (!env) throw new Error('Trakt is read with the instance secrets.')
    const listed = await readTraktTitles(deps, env, connector)
    return { ...(await titleWorks(deps, listed)), complete: true, unmatched: 0 }
  }
  if (connector.kind !== 'douban') throw new Error(`${connector.kind} lists no films.`)
  const entries = await deps.libraryImporters.douban.fetchEntries(connector.externalAccountId)
  const matched = await matchFilms(
    deps,
    entries.map((entry) => ({ source: 'douban', id: entry.sourceId })),
  )
  const listed: ListedTitle[] = []
  for (const entry of entries) {
    const title = matched.get(`douban:${entry.sourceId}`)
    if (title) listed.push({ ...title, status: entry.status === 'collect' ? 'watched' : 'saved', at: entry.markedAt })
  }
  return {
    ...(await titleWorks(deps, listed)),
    complete: matched.pending === 0,
    unmatched: matched.unmatched,
    pending: matched.pending,
  }
}

/** The catalog's second id of a Douban subject or a Letterboxd film. */
const FILM_ID_PROVIDERS = { douban: PROVIDERS.doubanFilm, letterboxd: PROVIDERS.letterboxdFilm } as const

/**
 * Douban and Letterboxd films by TMDB id. A film matched before is found by its id on its item,
 * in D1; AirMeta is asked only for the rest, and each film it matches keeps the id on its item,
 * so a list read again asks it for none of them. A miss has no item and is asked again on a
 * later read (AirMeta keeps the miss); a film AirMeta is still matching is pending.
 */
async function matchFilms(
  deps: Deps,
  queries: Array<{ source: 'douban' | 'letterboxd'; id: string }>,
): Promise<{ get(ref: string): TmdbTitleRef | undefined; unmatched: number; pending: number }> {
  const unique = [...new Map(queries.map((query) => [`${query.source}:${query.id}`, query])).values()]
  const found = new Map<string, TmdbTitleRef>()
  const known = new Map<string, string>()
  for (const source of ['douban', 'letterboxd'] as const) {
    const ids = unique.filter((query) => query.source === source).map((query) => query.id)
    if (ids.length === 0) continue
    const items = await deps.libraryCatalog.itemsByExternalIds(FILM_ID_PROVIDERS[source], ids)
    for (const [id, itemId] of items) known.set(`${source}:${id}`, itemId)
  }
  const views = await deps.libraryCatalog.views([...new Set(known.values())])
  for (const [ref, itemId] of known) {
    const title = parseTmdbMediaKey(views.get(itemId)?.mediaKey ?? '')
    if (title) found.set(ref, { kind: title.kind, tmdbId: title.tmdbId })
  }
  const asked = unique.filter((query) => !found.has(`${query.source}:${query.id}`))
  let unmatched = 0
  let pending = 0
  if (asked.length > 0) {
    if (!deps.filmIds) throw new Error('AirMeta, which matches these films to TMDB, is not available.')
    const answers = await deps.filmIds.match(asked)
    for (const [index, query] of asked.entries()) {
      const answer = answers[index]
      if (answer) {
        found.set(`${query.source}:${query.id}`, answer)
        const itemId = await titleItem(deps, answer)
        await deps.libraryCatalog.addExternalIds(itemId, [
          { provider: FILM_ID_PROVIDERS[query.source], externalId: query.id },
        ])
      } else if (answer === null) unmatched += 1
      else pending += 1
    }
  }
  return { get: (ref) => found.get(ref), unmatched, pending }
}

/** A film's or series' item, put in the catalog with its card when it does not know it. */
function titleItem(deps: Deps, title: TmdbTitleRef): Promise<string> {
  const mediaKey = buildTmdbMediaKey(title.kind, title.tmdbId)
  const key = title.kind === 'movie' ? movieKey(title.tmdbId) : seriesKey(title.tmdbId)
  return itemFor(deps, key, async () => [await deps.mediaKinds.video.library.itemOf(deps, mediaKey)])
}

/** The works of listed titles, each put in the catalog once; a series is asked for from its first season. */
async function titleWorks(deps: Deps, listed: ListedTitle[]): Promise<{ works: SubscribedWork[] }> {
  const works: SubscribedWork[] = []
  for (const title of listed) {
    const mediaKey = buildTmdbMediaKey(title.kind, title.tmdbId)
    const key = title.kind === 'movie' ? movieKey(title.tmdbId) : seriesKey(title.tmdbId)
    const itemId = await titleItem(deps, title)
    works.push({
      itemId,
      title: mediaKey,
      seasonNumber: null,
      request: { mediaKey, ...(title.kind === 'tv' ? { seasonNumber: 1 } : {}) },
      // Held when the library has any of a series' episodes, or the film.
      heldKeys: [key],
      mark: { status: title.status, resource: { mediaKey, kind: title.kind } },
      at: title.at,
      isNew: () => true,
    })
  }
  return { works }
}

// ─── Synced playlists ───────────────────────────────────────────────────────

/** A synced playlist's songs; one matched to MusicBrainz is requested on its recording and album. */
async function readPlaylist(deps: Deps, subscription: SubscriptionRecord): Promise<SourceRead> {
  if (!subscription.listId) return { works: [], complete: true, unmatched: 0 }
  const entries = await deps.songListsRepo.entries(subscription.listId)
  let unmatched = 0
  const works = entries.map(({ song }): SubscribedWork => {
    const matched = song.musicbrainz.status === 'matched' ? song.musicbrainz : null
    if (!matched) unmatched += 1
    return {
      itemId: song.id,
      title: song.title,
      seasonNumber: null,
      request: matched?.recordingKey
        ? { mediaKey: matched.recordingKey, ...(matched.albumKey ? { albumKey: matched.albumKey } : {}) }
        : null,
      mark: null,
      at: null,
      isNew: () => true,
    }
  })
  return { works, complete: true, unmatched }
}

// ─── Shared ─────────────────────────────────────────────────────────────────

/** The item a key names, described from what the source read when the catalog does not know it. */
async function itemFor(deps: Deps, key: CatalogKey, describe: () => Promise<string[]>): Promise<string> {
  const known = await deps.libraryCatalog.find(key)
  if (known) return known
  const ids = await describe()
  return ids.at(-1) as string
}

function isoDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10)
}
