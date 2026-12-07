import type { DownloaderKind } from '@shared/types/acquisition'
import type { DownloaderGateway } from '../../ports'
import { agentDownloaderGateway } from './agent'

export const downloaderGateways: Record<DownloaderKind, DownloaderGateway> = {
  airkino_agent: agentDownloaderGateway,
  airkino_cloud: agentDownloaderGateway,
}
