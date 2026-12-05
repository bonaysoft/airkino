// The subscription check (ADR 0022): one scheduled pass reads each followed subject that is due
// once, finds the works its follows have not handled, and either tells the follower (`notify`) or
// requests each one as the follower through createRequest (`auto`), under never-get, approval and
// quota. Web novels are checked by their chapter watch (novel-follows.ts).

import { bookAuthorIdFromKey } from '@shared/book-address'
import { parseTmdbMediaKey } from '@shared/media-key'
import type { BookFormat, SubscriptionSubject } from '@shared/types'
import { followFormats, readAuthorWorks } from './author-follows'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { notify } from './notifications'
import { checkFollowedNovels } from './novel-follows'
import type { DueSubscriptionRecord, RequestDisplay } from './ports'
import {
  createRequest,
  RequestAlreadyOpenError,
  RequestItemInvalidError,
  RequestNeverGetError,
  RequestQuotaExceededError,
} from './requests'
import { MetadataBusyError } from './resource-errors'
import { airedSeasons, readSeries } from './subscriptions'

/** How often a followed artist, author or series is read. */
export const SUBSCRIPTION_CHECK_MS = 24 * 60 * 60 * 1000
/** A subject that could not be read is tried again this soon. */
const RETRY_MS = 60 * 60 * 1000
/** A follow with more works to request than one check makes continues this soon. */
const CONTINUE_MS = 30 * 60 * 1000
/** How many follows one check reads; the rest wait for the next run. */
const CHECK_LIMIT = 50
/** How many requests one follow makes in one check. */
const REQUESTS_PER_CHECK = 20

/** A work a followed subject brought out: an album, a book or a season. */
export interface FollowedWork {
  /** The key the follow knows it by: the work's media key, or a season's number. */
  key: string
  mediaKey: string
  seasonNumber: number | null
  display: RequestDisplay
  /** Whether it came out after the follow began (a season: after the seasons the follow knew). */
  isNew: (follow: DueSubscriptionRecord) => boolean
}

export async function checkSubscriptions(deps: Deps, origin: string | undefined, now = Date.now()): Promise<void> {
  await checkFollowedNovels(deps, origin, now)
  const due = await deps.subscriptionsRepo.listDue(now, CHECK_LIMIT)
  const bySubject = new Map<string, DueSubscriptionRecord[]>()
  for (const follow of due) bySubject.set(follow.subjectKey, [...(bySubject.get(follow.subjectKey) ?? []), follow])
  for (const follows of bySubject.values()) {
    // Null when the subject cannot be read now: it is read again a day later, or an hour after a failure.
    let works: FollowedWork[] | null
    let wait = SUBSCRIPTION_CHECK_MS
    try {
      works = await readWorks(deps, follows, now)
    } catch (error) {
      // AirMeta is cooling down: stop, and the runner holds the cooldown.
      if (error instanceof MetadataBusyError) throw error
      console.warn(
        JSON.stringify({
          event: 'subscription.check.failed',
          subjectKey: follows[0]?.subjectKey,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
      works = null
      wait = RETRY_MS
    }
    for (const follow of follows) {
      if (works === null) {
        // Nothing read, nothing known: a first check waits until the subject can be read.
        await deps.subscriptionsRepo.recordCheck(follow.id, {
          known: follow.known,
          added: 0,
          checkedAt: follow.checkedAt,
          nextCheckAt: now + wait,
        })
        continue
      }
      await checkFollow(deps, follow, works, now)
    }
  }
}

/** The works of one subject, read once for all its due follows; null when it cannot be read now. */
async function readWorks(deps: Deps, follows: DueSubscriptionRecord[], now: number): Promise<FollowedWork[] | null> {
  const [first] = follows
  if (!first) return []
  const subject: SubscriptionSubject = first.subject
  if (subject === 'artist') {
    const artist = await deps.musicProvider.artist(await resolveMusicTargets(deps), first.subjectKey)
    return artist.albums.map((album) => ({
      key: album.mediaKey,
      mediaKey: album.mediaKey,
      seasonNumber: null,
      display: {
        title: album.title,
        year: album.releaseYear,
        imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl ?? null,
      },
      isNew: (follow) => Boolean(album.firstReleaseDate && album.firstReleaseDate >= isoDate(follow.createdAt)),
    }))
  }
  if (subject === 'author') {
    const authorId = bookAuthorIdFromKey(first.subjectKey)
    if (!authorId) return []
    const every = follows.some((follow) => follow.mode === 'auto' && follow.scope === 'all')
    // Null while Douban Book is off for a Douban author.
    const works = await readAuthorWorks(deps, authorId, every ? 'all' : 'new')
    if (!works) return null
    return works.map((work) => ({
      key: work.mediaKey,
      mediaKey: work.mediaKey,
      seasonNumber: null,
      display: {
        title: work.title,
        year: work.firstPublishYear ? String(work.firstPublishYear) : null,
        imageUrl: work.coverUrl,
      },
      isNew: (follow) =>
        work.firstPublishYear !== null && work.firstPublishYear >= new Date(follow.createdAt).getUTCFullYear(),
    }))
  }
  if (subject === 'series') {
    if (parseTmdbMediaKey(first.subjectKey)?.kind !== 'tv') return []
    const series = await readSeries(deps, first.subjectKey)
    const aired = new Set(airedSeasons(series.seasons, now))
    return series.seasons
      .filter((season) => aired.has(season.seasonNumber))
      .map((season) => ({
        key: String(season.seasonNumber),
        mediaKey: first.subjectKey,
        seasonNumber: season.seasonNumber,
        display: {
          title: series.display.title,
          year: season.airDate?.slice(0, 4) ?? null,
          imageUrl: season.posterUrl ?? series.display.imageUrl,
        },
        isNew: (follow) => season.seasonNumber > Math.max(0, ...(follow.known ?? []).map(Number)),
      }))
  }
  return []
}

/** One follow's check: what it has not handled yet is told of, or requested. */
async function checkFollow(
  deps: Deps,
  follow: DueSubscriptionRecord,
  works: FollowedWork[],
  now: number,
): Promise<void> {
  // What is not new: on the first check, an author's works of the follow's year already out or a
  // series' aired seasons (an artist's albums from the day of the follow are new); then what the
  // follow has handled.
  const baseline =
    follow.known ??
    (follow.subject === 'artist' ? [] : works.filter((work) => work.isNew(follow)).map((work) => work.key))
  const baselineKeys = new Set(baseline)
  const fresh = works.filter((work) => !baselineKeys.has(work.key) && work.isNew({ ...follow, known: baseline }))
  if (follow.mode === 'notify') {
    await deps.subscriptionsRepo.recordCheck(follow.id, {
      known: [...baseline, ...fresh.map((work) => work.key)],
      added: fresh.length,
      checkedAt: now,
      nextCheckAt: now + SUBSCRIPTION_CHECK_MS,
    })
    if (fresh.length > 0) await tellOfNewWorks(deps, follow, fresh, now)
    return
  }
  // Every work: what the follow has not handled yet, the works already out included.
  const every = follow.scope === 'all'
  const known = every && follow.known === null ? [] : baseline
  const knownKeys = new Set(known)
  const wanted = every ? works.filter((work) => !knownKeys.has(work.key)) : fresh
  const outcome = await requestWorks(deps, follow, wanted, new Set(fresh.map((work) => work.key)), known, now)
  await deps.subscriptionsRepo.recordCheck(follow.id, {
    known: outcome.known,
    added: 0,
    checkedAt: now,
    nextCheckAt: outcome.more ? now + CONTINUE_MS : now + SUBSCRIPTION_CHECK_MS,
  })
}

/**
 * Requests each wanted work as the follower. A work the follower asked for before (a withdrawn
 * request stays withdrawn), that the library holds, that is already requested or that is never
 * got is skipped; a work refused for the quota is requested at the next check. Returns the works
 * the follow now knows, and whether some are left for a later run.
 */
async function requestWorks(
  deps: Deps,
  follow: DueSubscriptionRecord,
  wanted: FollowedWork[],
  fresh: ReadonlySet<string>,
  known: string[],
  now: number,
): Promise<{ known: string[]; more: boolean }> {
  const handled = [...known]
  if (wanted.length === 0) return { known: handled, more: false }
  const formats: Array<BookFormat | null> = follow.subject === 'author' ? followFormats(follow.bookFormats) : [null]
  const asked = await deps.requestsRepo.listForRequester(
    follow.userId,
    wanted.map((work) => work.mediaKey),
    { includeWithdrawn: true },
  )
  // The first check of a follow adopts the open requests the follower made since it began: the
  // requests a follow made before follows were subscriptions.
  if (follow.checkedAt === null) {
    const wantedKeys = new Set(wanted.map((work) => work.mediaKey))
    const adopt = asked.filter(
      (request) =>
        wantedKeys.has(request.mediaKey) &&
        request.subscriptionId === null &&
        request.createdAt >= follow.createdAt &&
        (request.status === 'pending' || request.status === 'approved'),
    )
    if (adopt.length > 0) {
      await deps.requestsRepo.adoptForSubscription(
        follow.id,
        adopt.map((request) => request.id),
        now,
      )
    }
  }
  const askedKeys = new Set(asked.map((request) => workKey(request.mediaKey, request.seasonNumber, request.bookFormat)))
  const heldBooks =
    follow.subject === 'author'
      ? new Set((await deps.bookLibraryRepo.listFiles()).map((row) => workKey(row.book.bookKey, null, row.format)))
      : new Set<string>()
  const actor = { userId: follow.userId, isAdmin: follow.followerIsAdmin }
  let made = 0
  for (const work of wanted) {
    if (made >= REQUESTS_PER_CHECK) return { known: handled, more: true }
    if (follow.subject === 'artist' && (await deps.musicLibraryRepo.findAlbum(work.mediaKey))) {
      handled.push(work.key)
      continue
    }
    for (const format of formats) {
      const key = workKey(work.mediaKey, work.seasonNumber, format)
      if (askedKeys.has(key) || heldBooks.has(key)) continue
      try {
        const created = await createRequest(
          deps,
          actor,
          {
            mediaKey: work.mediaKey,
            ...(work.seasonNumber !== null ? { seasonNumber: work.seasonNumber } : {}),
            ...(format === 'audiobook' ? { bookFormat: format } : {}),
            subscriptionId: follow.id,
          },
          undefined,
          work.display,
        )
        made += 1
        if (created.status === 'approved') {
          // Searched by the next scheduled run.
          await deps.requestsRepo.setFulfilment(
            created.id,
            { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: null, nextSearchAt: now },
            now,
          )
        }
        if (follow.subject === 'author' && fresh.has(work.key) && format) {
          await notify(
            deps,
            {
              event: 'new-book',
              requesterId: follow.userId,
              payload: { title: work.display.title, year: work.display.year, author: follow.display.title, format },
            },
            now,
          )
        }
      } catch (error) {
        // The quota is spent: the rest are requested at the next check.
        if (error instanceof RequestQuotaExceededError) return { known: handled, more: false }
        if (
          !(error instanceof RequestAlreadyOpenError) &&
          !(error instanceof RequestNeverGetError) &&
          !(error instanceof RequestItemInvalidError)
        ) {
          throw error
        }
      }
    }
    handled.push(work.key)
  }
  return { known: handled, more: false }
}

async function tellOfNewWorks(deps: Deps, follow: DueSubscriptionRecord, works: FollowedWork[], now: number) {
  const subject = follow.subject as 'artist' | 'author' | 'series'
  const newest = works.at(-1)
  await notify(
    deps,
    {
      event: 'new-works',
      requesterId: follow.userId,
      payload:
        subject === 'series'
          ? { title: follow.display.title, seasonNumber: newest?.seasonNumber ?? null, followed: subject }
          : {
              title: follow.display.title,
              count: works.length,
              works: works.slice(0, 5).map((work) => work.display.title),
              followed: subject,
            },
    },
    now,
  )
}

function workKey(mediaKey: string, seasonNumber: number | null, format: BookFormat | null): string {
  return `${mediaKey} ${seasonNumber ?? ''} ${format ?? ''}`
}

function isoDate(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10)
}
