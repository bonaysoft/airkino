import { describe, expect, it } from 'vitest'
import { zmeAgentDownloaderGateway, zmeCloudDownloaderGateway } from './zme-agent'

describe('zme_agent and zme_cloud downloader gateways', () => {
  const config = { endpoint: '', credentials: {}, options: {} }
  const input = { downloaderId: 'd-1', sourceType: 'magnet' as const, uri: 'magnet:?xt=urn:btih:123' }

  it('exposes zme_agent supported sources and no-op submit/probe', async () => {
    expect(zmeAgentDownloaderGateway.supportedSourceTypes).toEqual(['magnet', 'torrent_url', 'http'])
    expect(await zmeAgentDownloaderGateway.submit(config, input)).toEqual({ externalTaskId: null })
    await expect(zmeAgentDownloaderGateway.probe(config)).resolves.toBeUndefined()
  })

  it('reserves zme_cloud with explicit unimplemented errors', async () => {
    await expect(zmeCloudDownloaderGateway.submit(config, input)).rejects.toThrow('zme_cloud')
    await expect(zmeCloudDownloaderGateway.probe(config)).rejects.toThrow('zme_cloud')
  })
})
