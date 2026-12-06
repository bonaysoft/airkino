import type { DownloaderGateway } from '../../ports'

export const airkinoAgentDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    // Dispatched directly via DownloaderHub Durable Object in createDownload.
  },
}
