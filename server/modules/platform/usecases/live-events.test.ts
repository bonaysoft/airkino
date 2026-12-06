import type { LiveEvent } from '@shared/types/platform'
import { describe, expect, it, vi } from 'vitest'
import type { LiveEventsGateway } from '../ports'
import { createMemoryJobsRepo } from '../testing'
import { enqueueJob } from './jobs'
import { membersListening, NO_LISTENER_PAUSE_MS, publishLive, resetLiveListeners, withLiveJobs } from './live-events'

function gateway(listeners = 1) {
  const published: LiveEvent[] = []
  const live: LiveEventsGateway = {
    publish: vi.fn(async (event: LiveEvent) => {
      published.push(event)
      return { listeners }
    }),
  }
  return { live, published }
}

describe('live events', () => {
  it('tell administrators which scan changed, only when a write took effect', async () => {
    const { live } = gateway()
    const jobsRepo = withLiveJobs(createMemoryJobsRepo(), live)
    const { job: scan } = await enqueueJob({ jobsRepo }, { kind: 'storage_scan', payload: {} }, 0)
    await jobsRepo.claim(scan.id, 'worker', 1, 60_000)
    // A write that did not happen, and a job that is no scan, say nothing.
    await jobsRepo.finish(scan.id, 'someone-else', { status: 'succeeded', result: null, error: null, now: 2 })
    await enqueueJob({ jobsRepo }, { kind: 'background_task', payload: {} }, 0)
    await jobsRepo.finish(scan.id, 'worker', { status: 'succeeded', result: null, error: null, now: 2 })

    expect(vi.mocked(live.publish).mock.calls).toEqual([
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
      [{ type: 'storage-scan.changed', id: scan.id }, 'admins'],
    ])
    const inner = createMemoryJobsRepo()
    expect(withLiveJobs(inner, undefined)).toBe(inner)
  })

  it('remember for a while that no member listens, and never fail on a hub that is down', async () => {
    resetLiveListeners()
    await publishLive(gateway(0).live, { type: 'request.changed' }, 'members', 1_000)
    expect(membersListening(1_000 + NO_LISTENER_PAUSE_MS - 1)).toBe(false)
    expect(membersListening(1_000 + NO_LISTENER_PAUSE_MS)).toBe(true)
    await publishLive(gateway(1).live, { type: 'request.changed' }, 'members', 2_000)
    expect(membersListening(2_000)).toBe(true)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const down: LiveEventsGateway = {
      publish: vi.fn(async () => {
        throw new Error('hub down')
      }),
    }
    await expect(publishLive(down, { type: 'request.changed' }, 'members', 3_000)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
