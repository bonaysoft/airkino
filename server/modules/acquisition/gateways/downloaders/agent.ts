import type { DownloaderGateway } from '../../ports'

export const agentDownloaderGateway: DownloaderGateway = {
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  supportsIdempotentSubmission: true,
  async submit() {},
}
