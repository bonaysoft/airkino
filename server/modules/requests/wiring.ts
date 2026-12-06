// Builds the requests module over D1. Only `server/composition.ts` and the API tests import this
// file: it loads drizzle and the schema, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { LiveEventsGateway } from '@server/modules/platform'
import type { RequestItems, Requests } from './ports'
import { createRequestRows } from './repos/requests'
import { withLiveRequests } from './usecases/live-events'
import { createRequestsRepo } from './usecases/requests-repo'

export { createRequestRows } from './repos/requests'

/**
 * The module over D1, reading its requests' items from the library's catalog, and announcing its
 * changes on the LiveHub when one is bound.
 */
export function createRequests(
  db: ReturnType<typeof createDb>,
  items: RequestItems,
  live?: LiveEventsGateway,
): Requests {
  return { requestsRepo: withLiveRequests(createRequestsRepo(createRequestRows(db), items), live) }
}
