import { env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { createEvents, defineEvent, eventDeliveryHandler, type JobHandlers, on, runJob } from '@server/modules/platform'
import { createMemoryJobQueue } from '@server/modules/platform/testing'
import { createJobsRepo, createLeasesRepo } from '@server/modules/platform/wiring'
import { describe, expect, it, vi } from 'vitest'

const NOW = 1_800_000_000_000
const noteFiled = defineEvent<{ noteId: string }>('note.filed')

describe('events over D1', () => {
  it('retries a failed subscriber from jobs until it succeeds, without failing the publisher [spec: platform/event-subscriber-retried]', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const deps = { jobsRepo: createJobsRepo(createDb(env)), jobQueue: createMemoryJobQueue() }
    const ran: string[] = []
    let failures = 1
    const subscribers = [
      on(noteFiled, 'first', async ({ noteId }) => {
        ran.push(`first:${noteId}`)
        if (failures-- > 0) throw new Error('first is not ready')
      }),
      on(noteFiled, 'second', async ({ noteId }) => void ran.push(`second:${noteId}`)),
    ]

    // The publisher's own write, then its event; what it answers does not depend on the subscribers.
    const leases = createLeasesRepo(createDb(env))
    const published = (async () => {
      await leases.acquire('publisher:n1', 'publisher', NOW, NOW + 60_000)
      await createEvents(
        deps,
        () => subscribers,
        () => NOW,
      ).publish(noteFiled({ noteId: 'n1' }))
      return 'stored'
    })()
    await expect(published).resolves.toBe('stored')
    expect(await leases.acquire('publisher:n1', 'someone-else', NOW + 1, NOW + 60_000)).toBe(false)
    expect(ran).toEqual(['first:n1', 'second:n1'])

    const rows = await env.DB.prepare(
      "SELECT id, status, payload FROM jobs WHERE kind = 'event_delivery' AND payload LIKE '%n1%'",
    ).all<{ id: string; status: string; payload: string }>()
    expect(rows.results).toHaveLength(1)
    const [row] = rows.results
    if (!row) throw new Error('The failed subscriber was not kept.')
    expect(row.status).toBe('queued')
    expect(JSON.parse(row.payload)).toEqual({
      event: { name: 'note.filed', payload: { noteId: 'n1' } },
      subscriber: 'first',
    })
    expect(deps.jobQueue.sent).toEqual([{ jobId: row.id, delaySeconds: undefined }])

    const handlers = { event_delivery: eventDeliveryHandler(subscribers) } as unknown as JobHandlers
    await runJob(deps, row.id, handlers, () => NOW + 1)
    expect(await deps.jobsRepo.get(row.id)).toMatchObject({ status: 'succeeded', attempts: 1 })
    expect(ran).toEqual(['first:n1', 'second:n1', 'first:n1'])
  })
})
