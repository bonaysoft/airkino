import type { DownloaderGateway } from '@server/usecases/ports'

export const airkinoAgentDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {
    // Dispatched directly via DownloaderHub Durable Object in createDownload.
    return { externalTaskId: null }
  },
}
