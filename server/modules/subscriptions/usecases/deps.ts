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
  trakt?: TraktGateway
}
