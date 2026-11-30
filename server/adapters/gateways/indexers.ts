import type { IndexerGateway } from '@server/usecases/ports'
import type { IndexerKind } from '@shared/types'
import { knabenIndexerGateway } from './knaben'
import { prowlarrIndexerGateway } from './prowlarr'

export const indexerGateways: Record<IndexerKind, IndexerGateway> = {
  prowlarr: prowlarrIndexerGateway,
  knaben: knabenIndexerGateway,
}
