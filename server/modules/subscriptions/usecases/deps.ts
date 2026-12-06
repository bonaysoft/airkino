// What the subscriptions use cases are given (ADR 0024): the module's own subscriptions and
// connected accounts, the requests they make and everything the requests stand on, and the
// outside lists and accounts `composition.ts` passes in.
import type { RequestsDeps } from '@server/modules/requests'
import type {
  ConnectorLoginAttemptsRepo,
  ConnectorsRepo,
  ImportListFetcher,
  LibraryEntryImporter,
  SubscriptionsRepo,
  TraktGateway,
} from '../ports'

export type Deps = RequestsDeps & {
  subscriptionsRepo: SubscriptionsRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  libraryImporters: { douban: LibraryEntryImporter }
  importListFetcher: ImportListFetcher
  /** Trakt with this instance's Trakt app; absent until Admin › Instance sets the Trakt app. */
  trakt?: TraktGateway
}
