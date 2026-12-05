import type { IndexerGateway } from '@server/usecases/ports'
import type { IndexerKind } from '@shared/types'
import { knabenIndexerGateway } from './knaben'
import { prowlarrIndexerGateway } from './prowlarr'
import { subsPleaseIndexerGateway } from './subsplease'
import { torrentsCsvIndexerGateway } from './torrentscsv'
import { torznabIndexerGateway } from './torznab'
import { ytsIndexerGateway } from './yts'

export const indexerGateways: Record<IndexerKind, IndexerGateway> = {
  prowlarr: prowlarrIndexerGateway,
  knaben: knabenIndexerGateway,
  // Jackett serves its indexers over Torznab.
  jackett: torznabIndexerGateway,
  torznab: torznabIndexerGateway,
  yts: ytsIndexerGateway,
  torrentscsv: torrentsCsvIndexerGateway,
  subsplease: subsPleaseIndexerGateway,
}
