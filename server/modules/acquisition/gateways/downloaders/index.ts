import type { DownloaderKind } from '@shared/types/acquisition'
import type { DownloaderGateway } from '../../ports'
import { airkinoAgentDownloaderGateway } from './airkino-agent'

export const downloaderGateways: Record<DownloaderKind, DownloaderGateway> = {
  airkino_agent: airkinoAgentDownloaderGateway,
  // The hosted downloader runs the same node behind the same DownloaderHub session.
  airkino_cloud: airkinoAgentDownloaderGateway,
}
