import { describe, expect, it } from 'vitest'
import { agentDownloaderGateway } from './agent'

describe('airkino_agent downloader gateway', () => {
  const config = { endpoint: '', credentials: {}, options: {} }
  const input = { downloaderId: 'd-1', sourceType: 'magnet' as const, uri: 'magnet:?xt=urn:btih:123' }

  it('exposes airkino_agent supported sources and a no-op submit', async () => {
    expect(agentDownloaderGateway.supportedSourceTypes).toEqual(['magnet', 'torrent_url', 'http'])
    await expect(agentDownloaderGateway.submit(config, input)).resolves.toBeUndefined()
  })
})
