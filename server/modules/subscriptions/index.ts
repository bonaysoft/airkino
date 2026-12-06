// The subscriptions module (ADR 0024): a member's standing instructions over sources of works (a
// followed artist, author or series, an outside list, a synced playlist, a connected account's
// lists), the works each has handled, and the connected accounts they read. Its check and routes
// still live in `server/usecases/` and `server/http/`, beside the requests they make.
import type { ConnectorLoginAttemptsRepo, ConnectorsRepo, SubscriptionsRepo } from './ports'

export * from './domain/imports'
export type * from './ports'
export {
  connectorRecord,
  createMemoryConnectorsRepo,
  createMemorySubscriptionsRepo,
  type MemoryConnectorsRepo,
  type MemorySubscriptionsRepo,
  subscriptionRecord,
} from './testing'

/** What the subscriptions module gives the rest of the server. */
export interface Subscriptions {
  subscriptionsRepo: SubscriptionsRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
}
