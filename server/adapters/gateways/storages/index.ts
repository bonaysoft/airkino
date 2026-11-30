import type { StorageGateway } from '@server/usecases/ports'
import type { StorageKind } from '@shared/types'
import { s3StorageGateway } from './s3'

export const storageGateways: Record<StorageKind, StorageGateway> = {
  s3: s3StorageGateway,
}
