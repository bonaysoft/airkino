// Builds the subscriptions module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads drizzle and the schema, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { Subscriptions } from './index'
import { createConnectorLoginAttemptsRepo } from './repos/connector-login-attempts'
import { createConnectorsRepo } from './repos/connectors'
import { createSubscriptionsRepo } from './repos/subscriptions'

export function createSubscriptions(db: ReturnType<typeof createDb>): Subscriptions {
  return {
    subscriptionsRepo: createSubscriptionsRepo(db),
    connectorsRepo: createConnectorsRepo(db),
    connectorLoginAttemptsRepo: createConnectorLoginAttemptsRepo(db),
  }
}
export { doubanLibraryImporter } from './providers/douban'
export { createImportListFetcher } from './providers/import-lists'
export { createTraktGateway } from './providers/trakt'
