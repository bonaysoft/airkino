import { MetadataBusyError } from '@server/kernel/errors'
import type { DomainEvent, EventPayload, Events, Platform } from '../ports'
import { dispatchJob, enqueueJob, type JobHandler } from './jobs'

export interface EventType<Payload extends EventPayload> {
  readonly name: string
  (payload: Payload): DomainEvent<Payload>
}

export function defineEvent<Payload extends EventPayload>(name: `${string}.${string}`): EventType<Payload> {
  const make = (payload: Payload): DomainEvent<Payload> => ({ name, payload })
  return Object.defineProperty(make, 'name', { value: name }) as EventType<Payload>
}

export interface EventSubscriber {
  readonly event: string
  readonly name: string
  readonly readsMetadata: boolean
  handle(payload: EventPayload): Promise<void>
}

export type EventSubscribers = readonly EventSubscriber[]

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

export interface DeliveryCooldown {
  until(): Promise<number | null>
  note(error: unknown): Promise<boolean>
}

async function busyUntil(cooldown: DeliveryCooldown | undefined, error: unknown, now: number) {
  if (!(error instanceof MetadataBusyError)) return null
  await cooldown?.note(error)
  return (await cooldown?.until()) ?? now + error.retryAfterSeconds * 1000
}

export interface EventDelivery {
  event: DomainEvent
  subscriber: string
}

type EventsDeps = Pick<Platform, 'jobsRepo' | 'jobQueue'>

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
    await dispatchJob(deps, job, now).catch(() => undefined)
    console.error(JSON.stringify({ ...record, jobId: job.id }))
  } catch (stored) {
    console.error(JSON.stringify({ ...record, kept: false, storeError: String(stored) }))
  }
}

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
