// Events (ADR 0025, decisions 5 and 6): how a module tells the modules it does not use what
// happened. The publisher declares the event; `composition.ts` lists its subscribers in order,
// and that list is the only place the two meet.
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
  handle(payload: EventPayload): Promise<void>
}

/** Every event's subscribers, in the order each event's are run. */
export type EventSubscribers = readonly EventSubscriber[]

/** Subscribes `name` to an event of type `type`. */
export function on<Payload extends EventPayload>(
  type: EventType<Payload>,
  name: string,
  handle: (payload: Payload) => Promise<void>,
): EventSubscriber {
  return { event: type.name, name, handle: (payload) => handle(payload as Payload) }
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
 */
export function createEvents(
  deps: EventsDeps,
  subscribers: () => EventSubscribers,
  now: () => number = Date.now,
): Events {
  return {
    async publish(event) {
      for (const subscriber of subscribers()) {
        if (subscriber.event !== event.name) continue
        try {
          await subscriber.handle(event.payload)
        } catch (error) {
          await keepForRetry(deps, { event, subscriber: subscriber.name }, error, now())
        }
      }
    },
  }
}

async function keepForRetry(deps: EventsDeps, delivery: EventDelivery, error: unknown, now: number) {
  const record = {
    event: 'event.subscriber.failed',
    eventName: delivery.event.name,
    subscriber: delivery.subscriber,
    errorClass: error instanceof Error ? error.name : 'UnknownError',
  }
  try {
    const { job } = await enqueueJob(deps, { kind: 'event_delivery', payload: delivery }, now)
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
 * has the job retried with the job runner's backoff; one no longer listed fails the job.
 */
export function eventDeliveryHandler(subscribers: EventSubscribers): JobHandler {
  return async (job) => {
    const { event, subscriber: name } = job.payload as EventDelivery
    const subscriber = subscribers.find((candidate) => candidate.event === event.name && candidate.name === name)
    if (!subscriber) return { status: 'failed', error: `${name} no longer subscribes to ${event.name}.` }
    await subscriber.handle(event.payload)
    return { status: 'succeeded' }
  }
}
