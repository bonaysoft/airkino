import { describe, expect, it } from 'vitest'
import { airkinoAgentDownloaderGateway } from './airkino-agent'

describe('airkino_agent downloader gateway', () => {
  const config = { endpoint: '', credentials: {}, options: {} }
  const input = { downloaderId: 'd-1', sourceType: 'magnet' as const, uri: 'magnet:?xt=urn:btih:123' }

  it('exposes airkino_agent supported sources and a no-op submit', async () => {
    expect(airkinoAgentDownloaderGateway.supportedSourceTypes).toEqual(['magnet', 'torrent_url', 'http'])
    expect(await airkinoAgentDownloaderGateway.submit(config, input)).toEqual({ externalTaskId: null })
  })
})
