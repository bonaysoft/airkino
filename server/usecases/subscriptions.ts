// A member's follows (ADR 0022): an artist, an author or a series, each a subscription whose
// source is the subject. A follow tells the member of new works (`notify`, the default) or
// requests them as the member (`auto`); the check that does so is subscription-check.ts. Ending a
// follow withdraws the requests it made that have not started downloading.

import { generateUuidV7 } from '@server/domain/uuidv7'
import { ResourceNotFoundError } from '@server/kernel/errors'
import { artistKey, authorKey, type CatalogKey } from '@server/modules/library'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { SubscriptionRecord } from '@server/modules/subscriptions'
import { bookAuthorIdFromKey, parseBookAuthorId } from '@shared/book-address'
import { musicRequestTarget, parseMusicBrainzArtistKey, parseTmdbMediaKey } from '@shared/media-key'
import type {
  MediaSeasonSummary,
  Subscription,
  SubscriptionInput,
  SubscriptionMode,
  SubscriptionSubject,
} from '@shared/types'
import { getBookAuthor } from './book-authors'
import type { Deps } from './deps'
import { titleCard } from './item-cards'
import { followedSeriesItem, refreshTitleSoon } from './item-refresh'
import { getMusicArtistPage } from './music-artist'

/** The follow cannot be made as asked: not a followable subject, or a setting it does not take. */
export class SubscriptionInvalidError extends Error {}

const SUBJECTS: readonly SubscriptionSubject[] = ['artist', 'author', 'series']

/** What a media key names, when it can be followed. */
export function subscriptionSubject(subjectKey: string): SubscriptionSubject | null {
  if (musicRequestTarget(subjectKey) === 'artist') return 'artist'
  if (bookAuthorIdFromKey(subjectKey)) return 'author'
  if (parseTmdbMediaKey(subjectKey)?.kind === 'tv') return 'series'
  return null
}

/** How a followed subject is shown: its item in the catalog. */
interface SubjectView {
  title: string
  imageUrl: string | null
}

function toSubscription(record: SubscriptionRecord, view: SubjectView | undefined): Subscription {
  return {
    id: record.id,
    subject: record.source as SubscriptionSubject,
    subjectKey: record.sourceKey,
    mode: record.action === 'request' ? 'auto' : 'notify',
    scope: record.scope,
    bookFormats: record.bookFormats,
    title: view?.title ?? record.sourceKey,
    subtitle: null,
    imageUrl: view?.imageUrl ?? null,
    newCount: record.newCount,
    endedAt: record.endedAt === null ? null : new Date(record.endedAt).toISOString(),
    createdAt: new Date(record.createdAt).toISOString(),
  }
}

/** Follows as the API gives them, each shown by its subject's item. */
async function toSubscriptions(deps: Deps, records: SubscriptionRecord[]): Promise<Subscription[]> {
  const views = await deps.libraryCatalog.views(records.flatMap((record) => (record.itemId ? [record.itemId] : [])))
  return records.map((record) => toSubscription(record, record.itemId ? views.get(record.itemId) : undefined))
}

export async function listSubscriptions(
  deps: Deps,
  userId: string,
  subject?: SubscriptionSubject,
): Promise<Subscription[]> {
  return toSubscriptions(deps, await deps.subscriptionsRepo.listForUser(userId, subject ? [subject] : SUBJECTS))
}

/** The member's follow of a subject, live or ended; null when they never followed it. */
export async function getSubscription(deps: Deps, userId: string, subjectKey: string): Promise<Subscription | null> {
  const record = await findFollow(deps, userId, subjectKey)
  return record ? ((await toSubscriptions(deps, [record]))[0] ?? null) : null
}

async function findFollow(deps: Deps, userId: string, subjectKey: string): Promise<SubscriptionRecord | null> {
  const subject = subscriptionSubject(subjectKey)
  return subject ? deps.subscriptionsRepo.find(userId, subject, subjectKey) : null
}

/**
 * Follows a subject, or changes how a followed one is followed. The subject is put in the catalog
 * as it shows now; the check reads its works at its next run.
 */
export async function followSubject(
  deps: Deps,
  userId: string,
  subjectKey: string,
  input: SubscriptionInput,
  language?: string,
  now = Date.now(),
): Promise<Subscription> {
  const subject = subscriptionSubject(subjectKey)
  if (!subject) throw new SubscriptionInvalidError('This cannot be followed.')
  const existing = await deps.subscriptionsRepo.find(userId, subject, subjectKey)
  const settings = followSettings(subject, input, existing?.endedAt === null ? existing : null)
  const itemId = await subjectItem(deps, subject, subjectKey, language)
  const record = await deps.subscriptionsRepo.subscribe({
    id: generateUuidV7(now),
    userId,
    source: subject,
    sourceKey: subjectKey,
    itemId,
    connectorId: null,
    listId: null,
    ...settings,
    title: null,
    url: null,
    frequency: null,
    newCount: 0,
    lastResult: null,
    lastError: null,
    nextCheckAt: now,
    checkedAt: null,
    createdAt: now,
    updatedAt: now,
    endedAt: null,
  })
  if (subject === 'series') refreshTitleSoon(deps, subjectKey)
  return (await toSubscriptions(deps, [record]))[0] as Subscription
}

/** The followed artist, author or series as an item of the catalog, described as its page shows it. */
async function subjectItem(
  deps: Deps,
  subject: SubscriptionSubject,
  subjectKey: string,
  language?: string,
): Promise<string> {
  // A followed series is an item, whose episodes the card refresher records for the calendar.
  if (subject === 'series') return followedSeriesItem(deps, subjectKey)
  let key: CatalogKey
  let card: () => Promise<{ title: string; imageUrl: string | null }>
  if (subject === 'artist') {
    key = artistKey(parseMusicBrainzArtistKey(subjectKey) as string)
    card = async () => {
      const artist = await getMusicArtistPage(deps, subjectKey)
      return { title: artist.name, imageUrl: artist.photoUrl }
    }
  } else {
    const authorId = bookAuthorIdFromKey(subjectKey) as string
    const author = parseBookAuthorId(authorId)
    if (!author) throw new SubscriptionInvalidError('This cannot be followed.')
    key = authorKey(author.source, author.id)
    card = async () => {
      const details = await getBookAuthor(deps, authorId, language)
      return { title: details.name, imageUrl: details.photoUrl }
    }
  }
  const known = await deps.libraryCatalog.find(key)
  if (known) return known
  const shown = await card()
  const ids = await deps.libraryCatalog.describe({
    collection: subject === 'artist' ? 'music' : 'books',
    items: [
      { key, card: { title: shown.title, ...(shown.imageUrl ? { details: { posterPath: shown.imageUrl } } : {}) } },
    ],
  })
  return ids.at(-1) as string
}

/** Changes a live follow's mode, scope or formats. */
export async function changeSubscription(
  deps: Deps,
  userId: string,
  subjectKey: string,
  input: SubscriptionInput,
  now = Date.now(),
): Promise<Subscription> {
  const current = await findFollow(deps, userId, subjectKey)
  if (!current) throw new ResourceNotFoundError('It is not followed.')
  const settings = followSettings(current.source as SubscriptionSubject, input, current)
  const updated = await deps.subscriptionsRepo.update(
    current.id,
    {
      ...settings,
      // Turning requests on reads the subject at the next run.
      ...(settings.action === 'request' && current.action !== 'request' ? { nextCheckAt: now } : {}),
    },
    now,
  )
  if (!updated) throw new ResourceNotFoundError('It is not followed.')
  return (await toSubscriptions(deps, [updated]))[0] as Subscription
}

/**
 * Ends a follow. Its requests that have not started downloading are withdrawn; those
 * downloading or done stay. Returns the ids withdrawn.
 */
export async function unfollowSubject(
  deps: Deps,
  userId: string,
  subjectKey: string,
  now = Date.now(),
): Promise<string[]> {
  const current = await findFollow(deps, userId, subjectKey)
  if (!current) throw new ResourceNotFoundError('It is not followed.')
  const withdrawn = await deps.requestsRepo.withdrawForSubscription(current.id, now)
  await deps.subscriptionsRepo.remove(current.id)
  return withdrawn
}

/** The member looked at the subject: its new works are no longer new to them. */
export async function markSubscriptionSeen(deps: Deps, userId: string, subjectKey: string): Promise<void> {
  const current = await findFollow(deps, userId, subjectKey)
  if (!current) throw new ResourceNotFoundError('It is not followed.')
  await deps.subscriptionsRepo.markSeen(current.id)
}

type FollowSettings = Pick<SubscriptionRecord, 'action' | 'scope' | 'bookFormats'>

/** The settings a follow takes, from what is asked and, when it is followed already, what it has. */
function followSettings(
  subject: SubscriptionSubject,
  input: SubscriptionInput,
  current: FollowSettings | null,
): FollowSettings {
  const currentMode: SubscriptionMode | null = current ? (current.action === 'request' ? 'auto' : 'notify') : null
  const mode = input.mode ?? currentMode ?? 'notify'
  const takesScope = subject === 'artist' || subject === 'author'
  if (input.scope && !takesScope) throw new SubscriptionInvalidError('Only an artist or an author takes a scope.')
  if (input.bookFormats && subject !== 'author') throw new SubscriptionInvalidError('Only an author takes formats.')
  return {
    action: mode === 'auto' ? 'request' : 'notify',
    scope: takesScope && mode === 'auto' ? (input.scope ?? current?.scope ?? 'new') : null,
    bookFormats: subject === 'author' ? (input.bookFormats ?? current?.bookFormats ?? 'ebook') : null,
  }
}

/** A series' title and poster from its item, which this makes when needed, and its seasons. */
export async function readSeries(
  deps: Deps,
  subjectKey: string,
  userId?: string,
  language?: string,
): Promise<{ display: { title: string; imageUrl: string | null }; seasons: MediaSeasonSummary[] }> {
  const tmdb = parseTmdbMediaKey(subjectKey)
  if (tmdb?.kind !== 'tv') throw new SubscriptionInvalidError('This cannot be followed.')
  const source = await resolveSourceTarget(deps, 'tmdb', { userId, language })
  await followedSeriesItem(deps, subjectKey)
  const [summary, seasons] = await Promise.all([titleCard(deps, tmdb), deps.mediaProvider.seasons(source, tmdb.tmdbId)])
  return { display: { title: summary.title, imageUrl: summary.posterUrl }, seasons }
}

/** The season numbers (specials aside) that have begun airing by `now`, in order. */
export function airedSeasons(seasons: readonly MediaSeasonSummary[], now: number): number[] {
  const today = new Date(now).toISOString().slice(0, 10)
  return seasons
    .filter((season) => season.seasonNumber > 0 && season.airDate !== null && season.airDate <= today)
    .map((season) => season.seasonNumber)
    .sort((a, b) => a - b)
}
