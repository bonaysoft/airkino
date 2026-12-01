import type { DownloaderGateway } from '@server/usecases/ports'

export const airkinoAgentDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    // Dispatched directly via DownloaderHub Durable Object in createDownload.
    return { externalTaskId: null }
  },
  async probe() {
    // Health for airkino_agent is probed via DownloaderHub live WebSocket status.
  },
}

export const airkinoCloudDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    throw new Error('airkino_cloud downloader is reserved for future hosted execution.')
  },
  async probe() {
    throw new Error('airkino_cloud downloader is not yet available.')
  },
}
