import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { movieKey } from '@server/modules/library'
import { createMemoryLibraryCatalog } from '@server/modules/library/testing'
import { createMemorySiteSettings, type LiveEventsGateway } from '@server/modules/platform'
import type { DomainEvent } from '@server/modules/platform/ports'
import { plainlyRequested } from '@server/test-support/requested-items'
import type { LiveEvent } from '@shared/types/platform'
import { describe, expect, it, vi } from 'vitest'
import type { RequestsRepo } from '../ports'
import { createMemoryRequestsRepo } from '../testing'
import type { Deps } from './deps'
import { announceRequestChanged, withLiveRequests } from './live-events'
import { requestWithdrawn, retellWithdrawals, withdrawRequest, withdrawRequestsOfSubscription } from './requests'

function gateway() {
  const published: LiveEvent[] = []
  const live: LiveEventsGateway = {
    publish: vi.fn(async (event: LiveEvent) => {
      published.push(event)
      return { listeners: 1 }
    }),
  }
  return { live, published }
}

/**
 * Requests as the wiring builds them, announcing on the LiveHub, with `request.withdrawn`'s
 * subscriber as composition.ts lists it.
 */
async function setup() {
  const { live, published } = gateway()
  const libraryCatalog = createMemoryLibraryCatalog()
  const memory = createMemoryRequestsRepo(libraryCatalog)
  const deps = {
    requestsRepo: withLiveRequests(memory, live),
    libraryCatalog,
    liveEvents: live,
    userSettings: createMemoryUserSettings(),
    siteSettings: createMemorySiteSettings(),
    mediaKinds: plainlyRequested(),
  } as unknown as Deps
  deps.events = {
    publish: async (event: DomainEvent) => {
      if (event.name === requestWithdrawn.name) await announceRequestChanged(deps)
    },
  } as Deps['events']
  const film = (tmdbId: number) => libraryCatalog.put(movieKey(tmdbId), { title: `Film ${tmdbId}` })
  const ask = async (id: string, tmdbId: number, subscriptionId: string | null = null) =>
    memory.create({
      id,
      requestedByUserId: 'alice',
      itemId: await film(tmdbId),
      createdAt: tmdbId,
      status: 'pending',
      subscriptionId,
    })
  return { deps, memory, published, ask }
}

describe('live events of requests', () => {
  it('tell members a request changed only when a write took effect, and leave withdrawals to their event', async () => {
    const { live, published } = gateway()
    const inner = {
      create: async () => ({ id: 'r1' }),
      setFulfilment: async () => undefined,
      transition: async () => false,
      withdraw: async () => true,
      withdrawForSubscription: async () => ['r1', 'r2'],
    } as unknown as RequestsRepo
    const requests = withLiveRequests(inner, live)

    await requests.create({} as never)
    await requests.setFulfilment('r1', {} as never, 0)
    await requests.transition('r1', 'approved', { status: 'completed' }, 0)
    await requests.withdraw('r1', 'alice', 0)
    await requests.withdrawForSubscription('follow-1', 0)

    expect(published).toEqual([{ type: 'request.changed' }, { type: 'request.changed' }])
    expect(withLiveRequests(inner, undefined)).toBe(inner)
    await announceRequestChanged({})
    expect(published).toHaveLength(2)
  })

  it('send one message for a withdrawal, and none for a withdrawal that changed nothing', async () => {
    const { deps, published, ask } = await setup()
    await ask('r1', 1)
    await ask('r2', 2)
    await withdrawRequest(deps, { userId: 'alice', isAdmin: false }, 'r1')
    expect(published).toEqual([{ type: 'request.changed' }])

    vi.spyOn(deps.requestsRepo, 'withdraw').mockResolvedValueOnce(false)
    await expect(withdrawRequest(deps, { userId: 'alice', isAdmin: false }, 'r2')).rejects.toThrow()
    expect(published).toHaveLength(1)
  })

  it('send one message per request a subscription withdraws, and one for a re-told withdrawal', async () => {
    const { deps, memory, published, ask } = await setup()
    await ask('r1', 1, 'follow-1')
    await ask('r2', 2, 'follow-1')
    await ask('r3', 3, 'follow-2')
    expect(await withdrawRequestsOfSubscription(deps, 'follow-1', 10)).toEqual(['r1', 'r2'])
    expect(published).toEqual([{ type: 'request.changed' }, { type: 'request.changed' }])

    // A withdrawn request whose download still fetches for its requester is told again.
    memory.store.addDownload('r1', { id: 'd1', status: 'failed', forUserId: 'alice' })
    expect(await retellWithdrawals(deps)).toBe(1)
    expect(published).toHaveLength(3)
  })
})
