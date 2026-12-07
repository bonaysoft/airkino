import type { DownloaderKind } from '@shared/types/acquisition'
import type { DownloaderGateway } from '../../ports'
import { airkinoAgentDownloaderGateway } from './airkino-agent'

export const downloaderGateways: Record<DownloaderKind, DownloaderGateway> = {
  airkino_agent: airkinoAgentDownloaderGateway,
  airkino_cloud: airkinoAgentDownloaderGateway,
}
