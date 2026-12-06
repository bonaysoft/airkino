// The live events of requests (`GET /api/live`): every member hears when a request changed. The
// repository announces its changes as it makes them, wrapped in the module's wiring around the
// LiveHub; a withdrawal is announced by `request.withdrawn`'s subscriber instead.
import { announcing, type LiveEventsGateway, type Platform, publishLive } from '@server/modules/platform'
import type { RequestsRepo } from '../ports'

/** Tells every member a request changed: `request.withdrawn`'s subscriber. */
export async function announceRequestChanged(deps: Pick<Platform, 'liveEvents'>): Promise<void> {
  if (deps.liveEvents) await publishLive(deps.liveEvents, { type: 'request.changed' }, 'members', Date.now())
}

/** Requests that tell every member when one changed, save a withdrawal (`announceRequestChanged`). */
export function withLiveRequests(repo: RequestsRepo, live: LiveEventsGateway | undefined): RequestsRepo {
  if (!live) return repo
  return announcing(
    repo,
    ['create', 'transition', 'setFulfilment', 'adoptForSubscription'] as const,
    async (_method, _args, result) => {
      if (result === null || result === false || (Array.isArray(result) && result.length === 0)) return
      await publishLive(live, { type: 'request.changed' }, 'members', Date.now())
    },
  )
}
