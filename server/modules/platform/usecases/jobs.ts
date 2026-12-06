import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import type { JobKind } from '@shared/jobs'
import type { Job, JobQueue, JobsRepo } from '../ports'

/** How long a started job is held before anyone may take it over; a running job renews it. */
export const JOB_LEASE_MS = 5 * 60_000
const HEARTBEAT_MS = 60_000
/** A job started this often without moving on fails. */
export const JOB_MAX_ATTEMPTS = 4
const RETRY_DELAY_MS = 60_000
/** Cloudflare Queues delays a message by twelve hours at most; recovery wakes a job that waits longer. */
const MAX_QUEUE_DELAY_SECONDS = 43_200
/** A queued job due for this long lost its queue message. */
const STALLED_AFTER_MS = 10 * 60_000
const RECOVERY_LIMIT = 100

type JobsDeps = { jobsRepo: JobsRepo; jobQueue: JobQueue }

/** The queue did not take the message for a job, which stays queued. */
export class JobDispatchError extends Error {
  constructor(options?: ErrorOptions) {
    super('The job could not be sent to the queue.', options)
    this.name = 'JobDispatchError'
  }
}

/** The queue message that wakes the consumer for a job. */
export interface JobMessage {
  type: 'job'
  jobId: string
  traceparent?: string
  tracestate?: string
}

/** What a handler made of one run of a job. */
export type JobOutcome =
  | { status: 'succeeded'; result?: unknown; progress?: unknown }
  | { status: 'failed'; error: string; result?: unknown; progress?: unknown }
  /** More is left to do, or nothing can be done before `runAfter`: the job goes back in the queue. */
  | { status: 'queued'; runAfter?: number; progress?: unknown }

/** Runs one job. A handler that throws has the job tried again, until it has been started too often. */
export type JobHandler = (job: Job) => Promise<JobOutcome>
export type JobHandlers = Record<JobKind, JobHandler>

export interface NewJob<Payload> {
  kind: JobKind
  /** Given a key, the job is not created while an unfinished job of its kind holds the key. */
  dedupeKey?: string
  payload: Payload
  requestedByUserId?: string | null
  /** When it is first due; now unless given. */
  runAfter?: number
}

/**
 * Creates a queued job, or returns the job that holds its key: the unfinished one, or the one
 * that finished while this was asked. It wakes nobody; `dispatchJob` does.
 */
export async function enqueueJob<Payload>(
  deps: Pick<JobsDeps, 'jobsRepo'>,
  input: NewJob<Payload>,
  now = Date.now(),
): Promise<{ job: Job<Payload>; created: boolean }> {
  const job: Job<Payload> = {
    id: generateUuidV7(now),
    kind: input.kind,
    dedupeKey: input.dedupeKey ?? null,
    payload: input.payload,
    progress: null,
    status: 'queued',
    attempts: 0,
    runAfter: input.runAfter ?? now,
    leaseOwner: null,
    leaseExpiresAt: null,
    result: null,
    error: null,
    requestedByUserId: input.requestedByUserId ?? null,
    startedAt: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  if (await deps.jobsRepo.insert(job)) return { job, created: true }
  const held = input.dedupeKey ? await latestJob(deps, input.kind, input.dedupeKey) : null
  if (!held) throw new Error(`The ${input.kind} job was not stored.`)
  return { job: held as Job<Payload>, created: false }
}

/** The latest job that held the key, finished or not. */
export async function latestJob(deps: Pick<JobsDeps, 'jobsRepo'>, kind: JobKind, dedupeKey: string) {
  const [job] = await deps.jobsRepo.listRecentByKeys(kind, [dedupeKey], 1)
  return job ?? null
}

/** Wakes the queue consumer for a queued job when it is due. Throws JobDispatchError. */
export async function dispatchJob(
  deps: Pick<JobsDeps, 'jobQueue'>,
  job: Pick<Job, 'id' | 'runAfter'>,
  now = Date.now(),
) {
  const delaySeconds = Math.min(MAX_QUEUE_DELAY_SECONDS, Math.max(0, Math.ceil((job.runAfter - now) / 1000)))
  try {
    await deps.jobQueue.send(job.id, delaySeconds || undefined)
  } catch (error) {
    throw new JobDispatchError({ cause: error })
  }
}

/**
 * Takes the job and has its kind's handler run it, then stores the outcome. Runs nothing when the
 * job is not due, finished, or held by someone whose lease has not expired; a job whose holder
 * went away is taken over here once its lease expires. Throws only when the job's own state
 * cannot be read or written, or JobDispatchError for a job that is not due yet.
 */
export async function runJob(deps: JobsDeps, id: string, handlers: JobHandlers, now: () => number = Date.now) {
  const owner = crypto.randomUUID()
  const startedAt = now()
  const job = await deps.jobsRepo.claim(id, owner, startedAt, startedAt + JOB_LEASE_MS)
  if (!job) {
    // A message that arrives before its job is due, as one sent for an earlier wait does, is sent
    // again for when it is. Otherwise the job would wait for the next recovery.
    const waiting = await deps.jobsRepo.get(id)
    if (waiting?.status === 'queued' && waiting.runAfter > startedAt) await dispatchJob(deps, waiting, startedAt)
    return
  }

  let outcome: JobOutcome | 'retry'
  let errorClass: string | undefined
  if (job.attempts > JOB_MAX_ATTEMPTS) {
    // Every earlier start ended without a word, as when the worker was stopped.
    outcome = { status: 'failed', error: 'interrupted' }
  } else {
    const stopHeartbeat = keepLease(deps.jobsRepo, id, owner, now)
    try {
      outcome = await handlers[job.kind](job)
    } catch (error) {
      errorClass = error instanceof Error ? error.name : 'UnknownError'
      outcome =
        job.attempts < JOB_MAX_ATTEMPTS
          ? 'retry'
          : { status: 'failed', error: error instanceof Error ? error.message : String(error) }
    } finally {
      await stopHeartbeat()
    }
  }

  const finishedAt = now()
  let stored: Job | null
  let runAfter: number | null = null
  if (outcome === 'retry') {
    runAfter = finishedAt + RETRY_DELAY_MS
    stored = await deps.jobsRepo.requeue(id, owner, { runAfter, resetAttempts: false, now: finishedAt })
  } else if (outcome.status === 'queued') {
    runAfter = outcome.runAfter ?? finishedAt
    stored = await deps.jobsRepo.requeue(id, owner, {
      runAfter,
      resetAttempts: true,
      progress: outcome.progress,
      now: finishedAt,
    })
  } else {
    stored = await deps.jobsRepo.finish(id, owner, {
      status: outcome.status,
      progress: outcome.progress,
      result: outcome.result ?? null,
      error: outcome.status === 'failed' ? outcome.error : null,
      now: finishedAt,
    })
  }

  let dispatched = true
  if (stored && runAfter !== null) {
    // A message that is not sent is sent by the next recovery.
    dispatched = await dispatchJob(deps, { id, runAfter }, finishedAt).then(
      () => true,
      () => false,
    )
  }
  const status = outcome === 'retry' ? 'queued' : outcome.status
  const record = JSON.stringify({
    event: 'job.run',
    jobId: id,
    kind: job.kind,
    status,
    attempts: job.attempts,
    durationMs: finishedAt - startedAt,
    errorClass,
    leaseLost: stored ? undefined : true,
    dispatched: dispatched ? undefined : false,
  })
  if (status === 'failed' || errorClass) console.error(record)
  else console.info(record)
}

/** Renews the lease while the job runs. A lost lease is found out when the outcome is stored. */
function keepLease(repo: JobsRepo, id: string, owner: string, now: () => number): () => Promise<void> {
  let inFlight: Promise<unknown> = Promise.resolve()
  const timer = setInterval(() => {
    inFlight = inFlight.then(() => {
      const renewedAt = now()
      return repo.renew(id, owner, renewedAt, renewedAt + JOB_LEASE_MS).catch(() => false)
    })
  }, HEARTBEAT_MS)
  return async () => {
    clearInterval(timer)
    await inFlight
  }
}

/**
 * Wakes the queue consumer again for a kind's jobs nobody is working on: queued ones long due,
 * whose message was lost, and running ones whose lease expired. Returns how many it woke.
 */
export async function recoverJobs(deps: JobsDeps, kind: JobKind, now = Date.now()): Promise<number> {
  const stalled = (await deps.jobsRepo.listUnfinished(kind, RECOVERY_LIMIT)).filter((job) =>
    job.status === 'queued' ? job.runAfter <= now - STALLED_AFTER_MS : (job.leaseExpiresAt ?? 0) < now,
  )
  for (const job of stalled) await dispatchJob(deps, { id: job.id, runAfter: now }, now)
  return stalled.length
}
