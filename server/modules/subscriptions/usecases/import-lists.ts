// List links (settings.html › Imports): a member follows a public list on Letterboxd, TMDB or
// MDBList, a subscription whose source is the list. Each sync saves its titles to their library,
// and under the `request` policy asks for the ones new to the list; the library is respected.
// Lists sync daily or weekly from the six-hourly cron, and at once when added or when the member asks.

import type { Env } from '@server/env'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { notify } from '@server/modules/notifications'
import { assertWithinLimit, dispatchJob, enqueueJob, type Job, type JobOutcome } from '@server/modules/platform'
import type {
  ImportListFrequency,
  ImportListInput,
  ImportListProvider,
  ImportListSummary,
  ImportPolicy,
} from '@shared/types/subscriptions'
import { type ImportListRef, isImdbLink, parseImportListUrl } from '../domain/imports'
import type { SubscriptionRecord } from '../ports'
import type { Deps } from './deps'
import { checkSubscription } from './subscription-check'
import { listKey, parseListKey } from './subscription-sources'

/** The link is not a public list on a supported site. */
export class ImportListUrlError extends Error {
  /** `imdb` when the link is on IMDb, which is imported through MDBList. */
  readonly reason: 'unsupported' | 'imdb'

  constructor(reason: 'unsupported' | 'imdb' = 'unsupported') {
    super(
      reason === 'imdb'
        ? 'IMDb lists are not read directly. Import the list into MDBList (mdblist.com) and paste the MDBList link.'
        : 'Paste the link of a public list on Letterboxd, TMDB or MDBList.',
    )
    this.reason = reason
  }
}

export async function listImportLists(deps: Deps, userId: string): Promise<ImportListSummary[]> {
  return (await deps.subscriptionsRepo.listForUser(userId, ['list'])).map(toSummary)
}

/** The member's list subscription, by id. */
async function ownList(deps: Deps, userId: string, id: string): Promise<SubscriptionRecord> {
  const list = await deps.subscriptionsRepo.get(id)
  if (!list || list.userId !== userId || list.source !== 'list') throw new ResourceNotFoundError('List not found.')
  return list
}

/** The list links Community's limit counts across the library (ADR 0010), by title. */
export async function countedListLinks(deps: Pick<Deps, 'subscriptionsRepo'>): Promise<string[]> {
  return (await deps.subscriptionsRepo.listLive('list', 10_000)).map((item) => item.title ?? item.sourceKey)
}

export async function addImportList(deps: Deps, userId: string, input: ImportListInput): Promise<ImportListSummary> {
  const ref = parseImportListUrl(input.url)
  if (!ref) throw new ImportListUrlError(isImdbLink(input.url) ? 'imdb' : 'unsupported')
  // Community syncs one list link across the library (ADR 0010).
  await assertWithinLimit(deps, 'listLinks', async () => (await countedListLinks(deps)).length)
  const now = Date.now()
  const record = await deps.subscriptionsRepo.create({
    id: generateUuidV7(now),
    userId,
    source: 'list',
    sourceKey: listKey(ref.provider, ref.externalId),
    itemId: null,
    connectorId: null,
    listId: null,
    action: actionOf(input.policy),
    scope: null,
    bookFormats: null,
    title: placeholderTitle(ref),
    url: ref.url,
    frequency: input.frequency,
    newCount: 0,
    lastResult: null,
    lastError: null,
    // Synced at once by its job; the scheduled sync takes it from then on.
    nextCheckAt: null,
    checkedAt: null,
    createdAt: now,
    updatedAt: now,
  })
  if (!record) throw new ResourceConflictError('You already follow this list.')
  await queueSubscriptionCheck(deps, userId, record.id)
  return toSummary(record)
}

export async function updateImportList(
  deps: Deps,
  userId: string,
  id: string,
  input: { frequency?: ImportListFrequency; policy?: ImportPolicy },
): Promise<ImportListSummary> {
  await ownList(deps, userId, id)
  const record = await deps.subscriptionsRepo.update(
    id,
    {
      ...(input.frequency ? { frequency: input.frequency } : {}),
      ...(input.policy ? { action: actionOf(input.policy) } : {}),
    },
    Date.now(),
  )
  if (!record) throw new ResourceNotFoundError('List not found.')
  return toSummary(record)
}

export async function deleteImportList(deps: Deps, userId: string, id: string): Promise<void> {
  await ownList(deps, userId, id)
  await deps.subscriptionsRepo.remove(id)
}

/** Queues a sync of the list now; returns the list as it stands. */
export async function requestImportListSync(deps: Deps, userId: string, id: string): Promise<ImportListSummary> {
  const list = await ownList(deps, userId, id)
  await queueSubscriptionCheck(deps, userId, id, true)
  return toSummary(list)
}

/**
 * Queues the lists whose daily or weekly sync is due, and the connected accounts due again
 * because AirMeta was still matching some of their films.
 */
export async function syncDueImportLists(deps: Deps, now = Date.now()): Promise<number> {
  const due = await deps.subscriptionsRepo.listDue(now, 500, ['list', 'account'])
  for (const subscription of due) await queueSubscriptionCheck(deps, subscription.userId, subscription.id)
  return due.length
}

/** What a subscription check job of one list or account is told: whose subscription. */
export interface SubscriptionCheckPayload {
  userId: string
  subscriptionId: string
  /** The member asked for it, so they are told how it went. */
  manual?: boolean
}

/** Queues a check of the subscription, or wakes the one already waiting for it. */
async function queueSubscriptionCheck(
  deps: Deps,
  userId: string,
  subscriptionId: string,
  manual = false,
): Promise<void> {
  const { job } = await enqueueJob<SubscriptionCheckPayload>(deps, {
    kind: 'subscription_check',
    dedupeKey: subscriptionId,
    payload: manual ? { userId, subscriptionId, manual } : { userId, subscriptionId },
    requestedByUserId: userId,
  })
  if (job.status === 'queued') await dispatchJob(deps, job)
}

/** Runs a list's or account's check job; films AirMeta is still matching come in at a later check. */
export async function runImportListSyncJob(deps: Deps, env: Env, job: Job): Promise<JobOutcome> {
  const { userId, subscriptionId, manual } = (job as Job<SubscriptionCheckPayload>).payload
  const error = await syncImportList(deps, env, userId, subscriptionId)
  if (manual) {
    const list = await deps.subscriptionsRepo.get(subscriptionId)
    await notify(deps, {
      event: 'list-sync-finished',
      requesterId: userId,
      onceKey: `list-sync-finished:${job.id}`,
      payload: {
        title: list?.title ?? list?.sourceKey,
        ...(error === null
          ? { sync: { added: list?.lastResult?.added ?? 0, requested: list?.lastResult?.requested ?? 0 } }
          : { reason: error }),
      },
    })
  }
  return error === null ? { status: 'succeeded' } : { status: 'failed', error }
}

/**
 * Reads the list or account and applies it. A failure is recorded on its subscription, which keeps
 * what it had, and returned as its reason; null when it synced or there was nothing to sync.
 */
export async function syncImportList(deps: Deps, env: Env, userId: string, id: string): Promise<string | null> {
  const subscription = await deps.subscriptionsRepo.get(id)
  if (!subscription || subscription.userId !== userId) return null
  if (subscription.source !== 'list' && subscription.source !== 'account') return null
  try {
    await checkSubscription(deps, env, subscription)
    return null
  } catch (error) {
    // AirMeta cooling down waits the job out.
    if (error instanceof MetadataBusyError) throw error
    return error instanceof Error ? error.message : 'The list could not be read.'
  }
}

function actionOf(policy: ImportPolicy): SubscriptionRecord['action'] {
  return policy === 'request' ? 'request' : 'mark'
}

const PROVIDER_NAMES: Record<ImportListProvider, string> = {
  letterboxd: 'Letterboxd',
  tmdb: 'TMDB',
  mdblist: 'MDBList',
}

/** What a list is called until its first sync reads its real name. */
function placeholderTitle(ref: ImportListRef): string {
  return `${PROVIDER_NAMES[ref.provider]} ${ref.externalId}`
}

function toSummary(record: SubscriptionRecord): ImportListSummary {
  const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())
  const result = record.lastResult
  return {
    id: record.id,
    provider: parseListKey(record.sourceKey)?.provider ?? 'tmdb',
    url: record.url ?? '',
    title: record.title ?? record.sourceKey,
    frequency: record.frequency ?? 'daily',
    policy: record.action === 'request' ? 'request' : 'save',
    itemCount: result?.scanned ?? 0,
    inLibraryCount: result?.held ?? 0,
    lastSyncedAt: iso(record.checkedAt),
    lastError: record.lastError,
    lastResult: result
      ? {
          scanned: result.scanned,
          added: result.added,
          requested: result.requested,
          unmatched: result.unmatched,
          pending: result.pending,
        }
      : null,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
  }
}
