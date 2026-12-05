// A member's follows (ADR 0022): an artist, an author, a series or a web novel. A follow tells
// the member of new works (`notify`, the default) or requests them as the member (`auto`); the
// check that does so is in subscription-check.ts. Ending a follow withdraws the requests it made
// that have not started downloading.

import { generateUuidV7 } from '@server/domain/uuidv7'
import { bookAuthorIdFromKey } from '@shared/book-address'
import { musicRequestTarget, parseTmdbMediaKey } from '@shared/media-key'
import { parseNovelMediaKey } from '@shared/novels'
import type { MediaSeasonSummary, Subscription, SubscriptionInput, SubscriptionSubject } from '@shared/types'
import { getBookAuthor } from './book-authors'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { getMusicArtistPage } from './music-artist'
import { startNovelWatch } from './novel-follows'
import type { SubscriptionDisplay, SubscriptionRecord } from './ports'
import { ResourceNotFoundError } from './resource-errors'
import { readTitleSummary } from './title-summaries'

/** The follow cannot be made as asked: not a followable subject, or a setting it does not take. */
export class SubscriptionInvalidError extends Error {}

/** What a media key names, when it can be followed. */
export function subscriptionSubject(subjectKey: string): SubscriptionSubject | null {
  if (musicRequestTarget(subjectKey) === 'artist') return 'artist'
  if (bookAuthorIdFromKey(subjectKey)) return 'author'
  if (parseTmdbMediaKey(subjectKey)?.kind === 'tv') return 'series'
  if (parseNovelMediaKey(subjectKey)) return 'novel'
  return null
}

export function toSubscription(record: SubscriptionRecord): Subscription {
  return {
    id: record.id,
    subject: record.subject,
    subjectKey: record.subjectKey,
    mode: record.mode,
    scope: record.scope,
    bookFormats: record.bookFormats,
    title: record.display.title,
    subtitle: record.display.subtitle,
    imageUrl: record.display.imageUrl,
    newCount: record.newCount,
    endedAt: record.endedAt === null ? null : new Date(record.endedAt).toISOString(),
    createdAt: new Date(record.createdAt).toISOString(),
  }
}

export async function listSubscriptions(
  deps: Deps,
  userId: string,
  subject?: SubscriptionSubject,
): Promise<Subscription[]> {
  return (await deps.subscriptionsRepo.listForUser(userId, subject)).map(toSubscription)
}

/**
 * Follows a subject, or changes how a followed one is followed. A novel is only told of. A
 * series knows the seasons aired when it is followed, so only later ones are new. The check
 * reads every other subject at its next run.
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
  const existing = await deps.subscriptionsRepo.get(userId, subjectKey)
  const settings = followSettings(subject, input, existing?.endedAt === null ? existing : null)
  let display: SubscriptionDisplay
  let known: string[] | null = null
  if (subject === 'novel') {
    const novel = await startNovelWatch(deps, subjectKey, now)
    display = { title: novel.title, subtitle: novel.author, imageUrl: novel.coverUrl }
  } else if (subject === 'series') {
    const series = await readSeries(deps, subjectKey, userId, language)
    display = series.display
    known = airedSeasons(series.seasons, now).map(String)
  } else if (subject === 'artist') {
    const artist = await getMusicArtistPage(deps, subjectKey)
    display = { title: artist.name, subtitle: null, imageUrl: artist.photoUrl }
  } else {
    const author = await getBookAuthor(deps, bookAuthorIdFromKey(subjectKey) as string, language)
    display = { title: author.name, subtitle: null, imageUrl: author.photoUrl }
  }
  const record = await deps.subscriptionsRepo.follow({
    id: generateUuidV7(now),
    userId,
    subject,
    subjectKey,
    ...settings,
    known,
    newCount: 0,
    display,
    // A novel is checked by its watch; anything else at the check's next run.
    nextCheckAt: subject === 'novel' ? null : now,
    checkedAt: null,
    createdAt: now,
    endedAt: null,
  })
  return toSubscription(record)
}

/** Changes a live follow's mode, scope or formats. */
export async function changeSubscription(
  deps: Deps,
  userId: string,
  subjectKey: string,
  input: SubscriptionInput,
  now = Date.now(),
): Promise<Subscription> {
  const current = await deps.subscriptionsRepo.get(userId, subjectKey)
  if (!current) throw new ResourceNotFoundError('It is not followed.')
  const settings = followSettings(current.subject, input, current)
  const updated = await deps.subscriptionsRepo.update(current.id, {
    ...settings,
    // Turning requests on reads the subject at the next run.
    ...(settings.mode === 'auto' && current.mode !== 'auto' && current.subject !== 'novel' ? { nextCheckAt: now } : {}),
  })
  if (!updated) throw new ResourceNotFoundError('It is not followed.')
  return toSubscription(updated)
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
  const current = await deps.subscriptionsRepo.get(userId, subjectKey)
  if (!current) throw new ResourceNotFoundError('It is not followed.')
  const withdrawn = await deps.requestsRepo.withdrawForSubscription(current.id, now)
  await deps.subscriptionsRepo.remove(userId, subjectKey)
  if (current.subject === 'novel') await deps.subscriptionsRepo.dropWatchIfUnfollowed(subjectKey)
  return withdrawn
}

/** The member looked at the subject: its new works are no longer new to them. */
export async function markSubscriptionSeen(deps: Deps, userId: string, subjectKey: string): Promise<void> {
  if (!(await deps.subscriptionsRepo.markSeen(userId, subjectKey))) {
    throw new ResourceNotFoundError('It is not followed.')
  }
}

type FollowSettings = Pick<SubscriptionRecord, 'mode' | 'scope' | 'bookFormats'>

/** The settings a follow takes, from what is asked and, when it is followed already, what it has. */
function followSettings(
  subject: SubscriptionSubject,
  input: SubscriptionInput,
  current: FollowSettings | null,
): FollowSettings {
  const mode = input.mode ?? current?.mode ?? 'notify'
  if (subject === 'novel' && mode === 'auto') {
    throw new SubscriptionInvalidError('A web novel is read on its platform, so it is only told of.')
  }
  const takesScope = subject === 'artist' || subject === 'author'
  if (input.scope && !takesScope) throw new SubscriptionInvalidError('Only an artist or an author takes a scope.')
  if (input.bookFormats && subject !== 'author') throw new SubscriptionInvalidError('Only an author takes formats.')
  return {
    mode,
    scope: takesScope && mode === 'auto' ? (input.scope ?? current?.scope ?? 'new') : null,
    bookFormats: subject === 'author' ? (input.bookFormats ?? current?.bookFormats ?? 'ebook') : null,
  }
}

/** A series' title, poster and seasons, read once through the TMDB source. */
export async function readSeries(
  deps: Deps,
  subjectKey: string,
  userId?: string,
  language?: string,
): Promise<{ display: SubscriptionDisplay; seasons: MediaSeasonSummary[] }> {
  const tmdb = parseTmdbMediaKey(subjectKey)
  if (tmdb?.kind !== 'tv') throw new SubscriptionInvalidError('This cannot be followed.')
  const source = await resolveSourceTarget(deps, 'tmdb', { userId, language })
  const [summary, seasons] = await Promise.all([
    readTitleSummary(deps, source, tmdb, 'background'),
    deps.mediaProvider.seasons(source, tmdb.tmdbId),
  ])
  return { display: { title: summary.title, subtitle: null, imageUrl: summary.posterUrl }, seasons }
}

/** The season numbers (specials aside) that have begun airing by `now`, in order. */
export function airedSeasons(seasons: readonly MediaSeasonSummary[], now: number): number[] {
  const today = new Date(now).toISOString().slice(0, 10)
  return seasons
    .filter((season) => season.seasonNumber > 0 && season.airDate !== null && season.airDate <= today)
    .map((season) => season.seasonNumber)
    .sort((a, b) => a - b)
}
