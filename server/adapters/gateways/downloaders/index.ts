import type { DownloaderGateway } from '@server/usecases/ports'
import type { DownloaderKind } from '@shared/types'
import { airkinoAgentDownloaderGateway } from './airkino-agent'

export const downloaderGateways: Record<DownloaderKind, DownloaderGateway> = {
  airkino_agent: airkinoAgentDownloaderGateway,
}
