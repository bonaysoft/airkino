// List links (settings.html › Imports): a member follows a public list on Letterboxd, TMDB or
// MDBList, a subscription whose source is the list. Each sync saves its titles to their library,
// and under the `request` policy asks for the ones new to the list; the library is respected.
// Lists sync daily or weekly from the six-hourly cron, and at once when added or when the member asks.

import { generateUuidV7 } from '@server/domain/uuidv7'
import type { Env } from '@server/env'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { dispatchJob, enqueueJob, type Job, type JobOutcome } from '@server/modules/platform'
import {
  type ImportListRef,
  isImdbLink,
  parseImportListUrl,
  type SubscriptionRecord,
} from '@server/modules/subscriptions'
import type {
  ImportListFrequency,
  ImportListInput,
  ImportListProvider,
  ImportListSummary,
  ImportPolicy,
} from '@shared/types'
import type { Deps } from './deps'
import { assertWithinLimit } from './editions'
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

export async function addImportList(deps: Deps, userId: string, input: ImportListInput): Promise<ImportListSummary> {
  const ref = parseImportListUrl(input.url)
  if (!ref) throw new ImportListUrlError(isImdbLink(input.url) ? 'imdb' : 'unsupported')
  // Community syncs one list link across the library (ADR 0010).
  await assertWithinLimit(deps, 'listLinks')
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
    endedAt: null,
  })
  if (!record) throw new ResourceConflictError('You already follow this list.')
  await queueImportListSync(deps, userId, record.id)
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
  await queueImportListSync(deps, userId, id)
  return toSummary(list)
}

/** Queues the lists whose daily or weekly sync is due. */
export async function syncDueImportLists(deps: Deps, now = Date.now()): Promise<number> {
  // An hour early, so a list synced at a cron run is due again at the same run a day or a week later.
  const due = await deps.subscriptionsRepo.listDue(now + 60 * 60_000, 500, ['list'])
  for (const list of due) await queueImportListSync(deps, list.userId, list.id)
  return due.length
}

/** What a list sync job is told: whose list. */
interface ImportListSyncPayload {
  userId: string
  listId: string
}

/** Queues a sync of the list, or wakes the one already waiting for it. */
async function queueImportListSync(deps: Deps, userId: string, listId: string): Promise<void> {
  const { job } = await enqueueJob<ImportListSyncPayload>(deps, {
    kind: 'import_list_sync',
    dedupeKey: listId,
    payload: { userId, listId },
    requestedByUserId: userId,
  })
  if (job.status === 'queued') await dispatchJob(deps, job)
}

/** Runs a list sync job: the list is checked once; films AirMeta is still matching come in at a later sync. */
export async function runImportListSyncJob(deps: Deps, env: Env, job: Job): Promise<JobOutcome> {
  const { userId, listId } = (job as Job<ImportListSyncPayload>).payload
  await syncImportList(deps, env, userId, listId)
  return { status: 'succeeded' }
}

/** Reads the list and applies it; a failure is recorded on the list. */
export async function syncImportList(deps: Deps, env: Env, userId: string, id: string): Promise<void> {
  const list = await deps.subscriptionsRepo.get(id)
  if (!list || list.userId !== userId || list.source !== 'list') return
  await checkSubscription(deps, env, list).catch((error) => {
    // A failure is on the list already; AirMeta cooling down waits the job out.
    if (error instanceof MetadataBusyError) throw error
  })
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
      ? { scanned: result.scanned, added: result.added, requested: result.requested, unmatched: result.unmatched }
      : null,
    createdAt: new Date(record.createdAt).toISOString(),
    updatedAt: new Date(record.updatedAt).toISOString(),
  }
}
