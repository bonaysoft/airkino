// The subscription check (ADR 0022, ADR 0024): one loop for every source of works. A source only
// reads the works it lists now (subscription-sources.ts); the check compares them with the works
// the subscription has handled (`subscription_items`) and marks, tells of or requests the rest as
// the member, through the same path as the member's own requests, under approval and quota.

import type { Env } from '@server/env'
import { MetadataBusyError } from '@server/kernel/errors'
import { saveLibraryState, setWatchedState } from '@server/modules/library'
import { notify } from '@server/modules/notifications'
import { type RequestTarget, requestedItem } from '@server/modules/requests'
import {
  chooseImportRequests,
  type DueSubscriptionRecord,
  type SubscriptionItemRecord,
  type SubscriptionRecord,
} from '@server/modules/subscriptions'
import type {
  SubscriptionCheckResult,
  SubscriptionItemState,
  SubscriptionSource,
  SubscriptionSubject,
} from '@shared/types'
import type { Deps } from './deps'
import { createRequest, RequestAlreadyOpenError, RequestItemInvalidError, RequestQuotaExceededError } from './requests'
import {
  type SourceRead,
  SUBSCRIPTION_SOURCE_READERS,
  type SubscribedWork,
  type SubscriptionSourceReader,
} from './subscription-sources'

/** A source that could not be read is tried again this soon. */
export const RETRY_MS = 60 * 60 * 1000
/**
 * A list or account with films AirMeta is still matching is read again this soon, which the
 * half-hourly check picks up within the hour.
 */
const PENDING_MS = 20 * 60 * 1000
/** How many followed subjects one scheduled check reads; the rest wait for the next run. */
const CHECK_LIMIT = 50

/** What one check did. */
export interface CheckOutcome extends SubscriptionCheckResult {
  /** Works were left for a later check. */
  more: boolean
}

/** Checks the followed artists, authors and series that are due, each subject read once. */
export async function checkSubscriptions(deps: Deps, env: Env | null, now = Date.now()): Promise<void> {
  const due = await deps.subscriptionsRepo.listDue(now, CHECK_LIMIT, ['artist', 'author', 'series'])
  const bySource = new Map<string, DueSubscriptionRecord[]>()
  for (const subscription of due) {
    const key = `${subscription.source} ${subscription.sourceKey}`
    bySource.set(key, [...(bySource.get(key) ?? []), subscription])
  }
  for (const subscriptions of bySource.values()) await checkGroup(deps, env, subscriptions, now)
}

/**
 * Checks one subscription now: a list or a connected account at its sync, a synced playlist after
 * its songs change. Throws MetadataBusyError while AirMeta cools down; any other failure is
 * recorded on the subscription and returned as null.
 */
export async function checkSubscription(
  deps: Deps,
  env: Env | null,
  subscription: SubscriptionRecord,
  now = Date.now(),
): Promise<CheckOutcome | null> {
  const memberIsAdmin = (await deps.membersRepo.get(subscription.userId))?.role === 'admin'
  const [outcome] = await checkGroup(deps, env, [{ ...subscription, memberIsAdmin }], now, true)
  return outcome ?? null
}

/** Reads one source for its due subscriptions, then checks each; a failure is recorded on each. */
async function checkGroup(
  deps: Deps,
  env: Env | null,
  subscriptions: DueSubscriptionRecord[],
  now: number,
  rethrow = false,
): Promise<Array<CheckOutcome | null>> {
  const [first] = subscriptions
  if (!first) return []
  const reader = SUBSCRIPTION_SOURCE_READERS[first.source]
  let read: SourceRead | null
  let error: string | null = null
  try {
    read = await reader.read(deps, env, subscriptions, now)
  } catch (failure) {
    // AirMeta is cooling down: stop, and the runner holds the cooldown.
    if (failure instanceof MetadataBusyError) throw failure
    console.warn(
      JSON.stringify({
        event: 'subscription.check.failed',
        source: first.source,
        sourceKey: first.sourceKey,
        message: failure instanceof Error ? failure.message : String(failure),
      }),
    )
    read = null
    error = failure instanceof Error ? failure.message : 'The source could not be read.'
    if (rethrow) {
      await recordUnread(deps, first, now, error)
      throw failure
    }
  }
  const outcomes: Array<CheckOutcome | null> = []
  for (const subscription of subscriptions) {
    if (read === null) {
      await recordUnread(deps, subscription, now, error)
      outcomes.push(null)
      continue
    }
    outcomes.push(await checkOne(deps, reader, subscription, read, now))
  }
  return outcomes
}

/** Nothing read, nothing handled: it is read again an hour later, or at its next turn when nothing failed. */
async function recordUnread(deps: Deps, subscription: SubscriptionRecord, now: number, error: string | null) {
  const reader = SUBSCRIPTION_SOURCE_READERS[subscription.source]
  await deps.subscriptionsRepo.recordCheck(subscription.id, {
    added: 0,
    checkedAt: subscription.checkedAt,
    nextCheckAt: error ? now + RETRY_MS : reader.nextCheckAt(subscription, now, false),
    ...(error ? { error } : {}),
  })
}

/** One subscription's check over what its source lists now. */
async function checkOne(
  deps: Deps,
  reader: SubscriptionSourceReader,
  subscription: DueSubscriptionRecord,
  read: SourceRead,
  now: number,
): Promise<CheckOutcome> {
  const handled = await deps.subscriptionsRepo.items(subscription.id)
  const works = uniqueWorks(read.works)
  const unseen = (work: SubscribedWork) => !handled.has(work.itemId)
  const outcome: CheckOutcome = {
    scanned: works.length,
    added: works.filter(unseen).length,
    saved: 0,
    watched: 0,
    requested: 0,
    unmatched: read.unmatched,
    pending: read.pending ?? 0,
    held: 0,
    more: false,
  }
  const states = new Map<string, SubscriptionItemState>()

  // Marks: what the source lists as saved or watched, the first time or when it moved to watched.
  for (const work of works) {
    if (!work.mark) continue
    const before = handled.get(work.itemId)
    const watched = work.mark.status === 'watched'
    if (before && (before.state === 'watched') === watched) continue
    if (watched) {
      await setWatchedState(deps, subscription.userId, work.mark.resource, true, work.at ?? undefined, {
        prefetch: false,
      })
      outcome.watched += 1
      states.set(work.itemId, 'watched')
    } else {
      await saveLibraryState(deps, subscription.userId, work.mark.resource, work.at ?? undefined, { prefetch: false })
      outcome.saved += 1
      states.set(work.itemId, before?.state ?? 'seen')
    }
  }

  // Tells: what is new to the subscription.
  const fresh = works.filter((work) => unseen(work) && work.isNew(subscription))
  if (subscription.action === 'notify') {
    for (const work of works) if (unseen(work)) states.set(work.itemId, 'seen')
    if (fresh.length > 0) await tellOfNewWorks(deps, subscription, fresh, now)
  }

  // Requests: what is new to it, or every work it lists when it takes every one, and what the
  // quota held back before. A work never requested is passed over once; one not chosen from a
  // long backlog is never requested.
  if (subscription.action === 'request') {
    const every = subscription.scope === 'all'
    const wanted = works.filter(
      (work) =>
        work.request !== null &&
        work.mark?.status !== 'watched' &&
        (handled.get(work.itemId)?.state === 'waiting' || (unseen(work) && (every || work.isNew(subscription)))),
    )
    for (const work of works) {
      if (unseen(work) && work.request !== null && !states.has(work.itemId) && !wanted.includes(work))
        states.set(work.itemId, 'seen')
    }
    const chosen = reader.requestsRecentBacklog ? chooseFrom(wanted, handled, now) : wanted
    for (const work of wanted) if (!chosen.includes(work)) states.set(work.itemId, 'seen')
    const requested = await requestWorks(deps, reader, subscription, chosen, new Set(fresh), now)
    for (const [itemId, state] of requested.states) states.set(itemId, state)
    outcome.requested = requested.made
    outcome.more = requested.more
  }

  const writes = [...states].flatMap(([itemId, state]) =>
    handled.get(itemId)?.state === state ? [] : [{ itemId, state }],
  )
  if (writes.length > 0) await deps.subscriptionsRepo.recordItems(subscription.id, writes, now)
  if (read.complete && reader.forgetsDropped) {
    await deps.subscriptionsRepo.forgetItemsExcept(
      subscription.id,
      works.map((work) => work.itemId),
    )
  }
  outcome.held = (await deps.libraryCatalog.holdsItems(works.map((work) => work.itemId))).filter(Boolean).length
  const next = reader.nextCheckAt(subscription, now, outcome.more)
  await deps.subscriptionsRepo.recordCheck(subscription.id, {
    added: subscription.action === 'notify' ? fresh.length : 0,
    checkedAt: now,
    nextCheckAt: outcome.pending > 0 ? Math.min(next ?? Number.POSITIVE_INFINITY, now + PENDING_MS) : next,
    result: {
      scanned: outcome.scanned,
      added: outcome.added,
      saved: outcome.saved,
      watched: outcome.watched,
      requested: outcome.requested,
      unmatched: outcome.unmatched,
      pending: outcome.pending,
      held: outcome.held,
    },
    error: null,
  })
  if (read.title && read.title !== subscription.title) {
    await deps.subscriptionsRepo.update(subscription.id, { title: read.title }, now)
  }
  return outcome
}

/** The works a source lists, each once; one listed twice keeps its watched mark. */
function uniqueWorks(works: readonly SubscribedWork[]): SubscribedWork[] {
  const byItem = new Map<string, SubscribedWork>()
  for (const work of works) {
    const current = byItem.get(work.itemId)
    if (!current || (current.mark?.status === 'saved' && work.mark?.status === 'watched')) byItem.set(work.itemId, work)
  }
  return [...byItem.values()]
}

/** Of a list's wanted titles, those a sync requests: a first sync's long backlog by its recent marks. */
function chooseFrom(
  wanted: SubscribedWork[],
  handled: ReadonlyMap<string, SubscriptionItemRecord>,
  now: number,
): SubscribedWork[] {
  const chosen = chooseImportRequests(
    wanted.map((work) => ({
      mediaKey: work.itemId,
      at: work.at,
      retry: handled.get(work.itemId)?.state === 'waiting',
    })),
    handled.size === 0,
    now,
  )
  return wanted.filter((work) => chosen.has(work.itemId))
}

/**
 * Requests each chosen work as the member. A work they asked for before (a withdrawn request stays
 * withdrawn), the library holds or that is already requested or never got is skipped; a work
 * refused for the quota waits for the next check, and so do the rest.
 */
async function requestWorks(
  deps: Deps,
  reader: SubscriptionSourceReader,
  subscription: DueSubscriptionRecord,
  chosen: SubscribedWork[],
  fresh: ReadonlySet<SubscribedWork>,
  now: number,
): Promise<{ states: Map<string, SubscriptionItemState>; made: number; more: boolean }> {
  const states = new Map<string, SubscriptionItemState>()
  if (chosen.length === 0) return { states, made: 0, more: false }
  const targets = chosen.map((work) => work.request as RequestTarget)
  const asked = await deps.requestsRepo.listForRequester(
    subscription.userId,
    [...new Set(targets.map((target) => target.mediaKey))],
    { includeWithdrawn: true },
  )
  await adoptRequests(deps, subscription, asked, now)
  const askedKeys = new Set(asked.map((request) => workKey(request.mediaKey, request.seasonNumber ?? undefined)))
  const actor = { userId: subscription.userId, isAdmin: subscription.memberIsAdmin }
  let made = 0
  for (const [index, work] of chosen.entries()) {
    if (made >= reader.requestsPerCheck) return { states, made, more: true }
    const target = targets[index] as RequestTarget
    if (askedKeys.has(workKey(target.mediaKey, target.seasonNumber)) || (await isHeld(deps, work, target))) {
      states.set(work.itemId, 'skipped')
      continue
    }
    try {
      const created = await createRequest(deps, actor, { ...target, subscriptionId: subscription.id })
      made += 1
      states.set(work.itemId, 'requested')
      // Searched by the next scheduled run, a batch at a time.
      if (created.status === 'approved') {
        await deps.requestsRepo.setFulfilment(
          created.id,
          { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: null, nextSearchAt: now },
          now,
        )
      }
      if (reader.tellsOfRequests && fresh.has(work)) await tellOfRequestedWork(deps, subscription, work, now)
    } catch (error) {
      // The quota is spent: the rest are requested at the next check.
      if (error instanceof RequestQuotaExceededError) {
        for (const left of chosen.slice(index)) states.set(left.itemId, 'waiting')
        return { states, made, more: false }
      }
      if (!(error instanceof RequestAlreadyOpenError) && !(error instanceof RequestItemInvalidError)) throw error
      states.set(work.itemId, 'skipped')
    }
  }
  return { states, made, more: false }
}

/**
 * The first check of a follow adopts the open requests its member made for its works since it
 * began, so ending the follow withdraws them as it does its own.
 */
async function adoptRequests(
  deps: Deps,
  subscription: SubscriptionRecord,
  asked: Awaited<ReturnType<Deps['requestsRepo']['listForRequester']>>,
  now: number,
): Promise<void> {
  if (subscription.checkedAt !== null) return
  const adopt = asked.filter(
    (request) =>
      request.subscriptionId === null &&
      request.createdAt >= subscription.createdAt &&
      (request.status === 'pending' || request.status === 'approved'),
  )
  if (adopt.length === 0) return
  await deps.requestsRepo.adoptForSubscription(
    subscription.id,
    adopt.map((request) => request.id),
    now,
  )
}

async function isHeld(deps: Deps, work: SubscribedWork, target: RequestTarget): Promise<boolean> {
  let keys = work.heldKeys
  if (!keys) {
    try {
      const named = requestedItem(deps.mediaKinds.request, target)
      keys = named ? [named.key] : []
    } catch {
      keys = []
    }
  }
  if (keys.length === 0) return false
  return (await deps.libraryCatalog.holds(keys)).some(Boolean)
}

async function tellOfNewWorks(deps: Deps, subscription: SubscriptionRecord, works: SubscribedWork[], now: number) {
  const followed = subjectOf(subscription.source)
  if (!followed) return
  const title = await subjectTitle(deps, subscription)
  const newest = works.at(-1)
  await notify(
    deps,
    {
      event: 'new-works',
      requesterId: subscription.userId,
      payload:
        followed === 'series'
          ? { title, seasonNumber: newest?.seasonNumber ?? null, followed }
          : { title, count: works.length, works: works.slice(0, 5).map((work) => work.title), followed },
    },
    now,
  )
}

async function tellOfRequestedWork(deps: Deps, subscription: SubscriptionRecord, work: SubscribedWork, now: number) {
  const view = (await deps.libraryCatalog.views([work.itemId])).get(work.itemId)
  await notify(
    deps,
    {
      event: 'new-book',
      requesterId: subscription.userId,
      payload: { title: work.title, year: view?.year ?? null, author: await subjectTitle(deps, subscription) },
    },
    now,
  )
}

/** The followed artist's, author's or series' name, as the catalog shows it. */
export async function subjectTitle(deps: Deps, subscription: SubscriptionRecord): Promise<string> {
  if (!subscription.itemId) return subscription.title ?? subscription.sourceKey
  return (
    (await deps.libraryCatalog.views([subscription.itemId])).get(subscription.itemId)?.title ?? subscription.sourceKey
  )
}

function subjectOf(source: SubscriptionSource): SubscriptionSubject | null {
  return source === 'artist' || source === 'author' || source === 'series' ? source : null
}

function workKey(mediaKey: string, seasonNumber: number | undefined): string {
  return `${mediaKey} ${seasonNumber ?? ''}`
}
