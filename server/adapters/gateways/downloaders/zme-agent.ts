import type { DownloaderGateway } from '@server/usecases/ports'

export const zmeAgentDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    // Dispatched directly via DownloaderHub Durable Object in createDownload.
    return { externalTaskId: null }
  },
  async probe() {
    // Health for zme_agent is probed via DownloaderHub live WebSocket status.
  },
}

export const zmeCloudDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    throw new Error('zme_cloud downloader is reserved for future hosted execution.')
  },
  async probe() {
    throw new Error('zme_cloud downloader is not yet available.')
  },
}
