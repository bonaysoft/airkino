// Builds the requests module over D1. Only `server/composition.ts` and the API tests import this
// file: it loads drizzle and the schema, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { RequestItems, Requests } from './index'
import { createRequestRows } from './repos/requests'
import { createRequestsRepo } from './usecases/requests-repo'

export { createRequestRows } from './repos/requests'

/** The module over D1, reading its requests' items from the library's catalog. */
export function createRequests(db: ReturnType<typeof createDb>, items: RequestItems): Requests {
  return { requestsRepo: createRequestsRepo(createRequestRows(db), items) }
}
