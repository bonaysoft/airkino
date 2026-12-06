// Events (ADR 0025, decisions 5 and 6): how a module tells the modules it does not use what
// happened. The publisher declares the event; `composition.ts` lists its subscribers in order,
// and that list is the only place the two meet.
import { MetadataBusyError } from '@server/kernel/errors'
import type { DomainEvent, EventPayload, Events, Platform } from '../ports'
import { dispatchJob, enqueueJob, type JobHandler } from './jobs'

/** An event as its publisher declares it: called with its payload, it makes one to publish. */
export interface EventType<Payload extends EventPayload> {
  readonly name: string
  (payload: Payload): DomainEvent<Payload>
}

/**
 * Declares an event. Its name says what happened, in the past tense (`member.removed`), and its
 * payload carries the ids a subscriber needs to act on it, never the rows themselves.
 */
export function defineEvent<Payload extends EventPayload>(name: `${string}.${string}`): EventType<Payload> {
  const make = (payload: Payload): DomainEvent<Payload> => ({ name, payload })
  // A function's own `name` is read-only to assignment but may be redefined.
  return Object.defineProperty(make, 'name', { value: name }) as EventType<Payload>
}

/**
 * One module's reaction to an event. It runs in the request that published the event, after the
 * publisher's write. When it throws it is run again from `jobs`, later and maybe more than once,
 * so it must be safe to run twice: it acts on the ids it is given as they stand when it runs, and
 * finds what an earlier run already did done (an upsert, a delete, a check before it sends).
 */
export interface EventSubscriber {
  readonly event: string
  /** Who reacts, unique among the event's subscribers; a retry finds the subscriber by it. */
  readonly name: string
  /** It reads AirMeta, so it waits out AirMeta's cooldown instead of running into it. */
  readonly readsMetadata: boolean
  handle(payload: EventPayload): Promise<void>
}

/** Every event's subscribers, in the order each event's are run. */
export type EventSubscribers = readonly EventSubscriber[]

/** Subscribes `name` to an event of type `type`. */
export function on<Payload extends EventPayload>(
  type: EventType<Payload>,
  name: string,
  handle: (payload: Payload) => Promise<void>,
  options: { readsMetadata?: boolean } = {},
): EventSubscriber {
  return {
    event: type.name,
    name,
    readsMetadata: options.readsMetadata ?? false,
    handle: (payload) => handle(payload as Payload),
  }
}

/**
 * AirMeta's cooldown as event delivery heeds it (the metadata module keeps it): when it ends, or
 * null, and holding it when an error is AirMeta saying it is busy.
 */
export interface DeliveryCooldown {
  until(): Promise<number | null>
  note(error: unknown): Promise<boolean>
}

/**
 * When a subscriber that met AirMeta busy, or that reads AirMeta while it cools down, runs again:
 * when the cooldown ends, or after the busy answer's retry-after. Null for any other failure.
 */
async function busyUntil(cooldown: DeliveryCooldown | undefined, error: unknown, now: number) {
  if (!(error instanceof MetadataBusyError)) return null
  await cooldown?.note(error)
  return (await cooldown?.until()) ?? now + error.retryAfterSeconds * 1000
}

/** What a retried subscriber's job carries: the event and who failed to react to it. */
export interface EventDelivery {
  event: DomainEvent
  subscriber: string
}

type EventsDeps = Pick<Platform, 'jobsRepo' | 'jobQueue'>

/**
 * Publishes to the subscribers `subscribers()` lists. Each runs in turn; one that throws is kept
 * as an `event_delivery` job and the next still runs. Publishing never throws for a subscriber.
 * A subscriber that reads AirMeta does not run while it cools down, and one that met it busy is
 * kept for when the cooldown ends.
 */
export function createEvents(
  deps: EventsDeps,
  subscribers: () => EventSubscribers,
  now: () => number = Date.now,
  cooldown?: DeliveryCooldown,
): Events {
  return {
    async publish(event) {
      for (const subscriber of subscribers()) {
        if (subscriber.event !== event.name) continue
        const delivery = { event, subscriber: subscriber.name }
        const waiting = subscriber.readsMetadata ? await cooldown?.until() : null
        if (waiting) {
          await keepForRetry(deps, delivery, null, now(), waiting)
          continue
        }
        try {
          await subscriber.handle(event.payload)
        } catch (error) {
          const at = now()
          await keepForRetry(deps, delivery, error, at, (await busyUntil(cooldown, error, at)) ?? at)
        }
      }
    },
  }
}

async function keepForRetry(deps: EventsDeps, delivery: EventDelivery, error: unknown, now: number, runAfter: number) {
  const record = {
    event: error === null ? 'event.subscriber.deferred' : 'event.subscriber.failed',
    eventName: delivery.event.name,
    subscriber: delivery.subscriber,
    ...(error === null ? {} : { errorClass: error instanceof Error ? error.name : 'UnknownError' }),
  }
  try {
    const { job } = await enqueueJob(deps, { kind: 'event_delivery', payload: delivery, runAfter }, now)
    // A message that is not sent is sent by the next recovery.
    await dispatchJob(deps, job, now).catch(() => undefined)
    console.error(JSON.stringify({ ...record, jobId: job.id }))
  } catch (stored) {
    // The jobs table could not take it: the subscriber's work is lost, so say so loudly.
    console.error(JSON.stringify({ ...record, kept: false, storeError: String(stored) }))
  }
}

/**
 * Runs an `event_delivery` job: the named subscriber of the event, again. A subscriber that throws
 * has the job retried with the job runner's backoff; one no longer listed fails the job. Waiting
 * out AirMeta's cooldown puts the job off without using up an attempt.
 */
export function eventDeliveryHandler(
  subscribers: EventSubscribers,
  cooldown?: DeliveryCooldown,
  now: () => number = Date.now,
): JobHandler {
  return async (job) => {
    const { event, subscriber: name } = job.payload as EventDelivery
    const subscriber = subscribers.find((candidate) => candidate.event === event.name && candidate.name === name)
    if (!subscriber) return { status: 'failed', error: `${name} no longer subscribes to ${event.name}.` }
    const waiting = subscriber.readsMetadata ? await cooldown?.until() : null
    if (waiting) return { status: 'queued', runAfter: waiting }
    try {
      await subscriber.handle(event.payload)
    } catch (error) {
      const runAfter = await busyUntil(cooldown, error, now())
      if (runAfter === null) throw error
      return { status: 'queued', runAfter }
    }
    return { status: 'succeeded' }
  }
}
