import { describe, expect, it } from 'vitest'
import { airkinoAgentDownloaderGateway, airkinoCloudDownloaderGateway } from './airkino-agent'

describe('airkino_agent and airkino_cloud downloader gateways', () => {
  const config = { endpoint: '', credentials: {}, options: {} }
  const input = { downloaderId: 'd-1', sourceType: 'magnet' as const, uri: 'magnet:?xt=urn:btih:123' }

  it('exposes airkino_agent supported sources and no-op submit/probe', async () => {
    expect(airkinoAgentDownloaderGateway.supportedSourceTypes).toEqual(['magnet', 'torrent_url', 'http'])
    expect(await airkinoAgentDownloaderGateway.submit(config, input)).toEqual({ externalTaskId: null })
    await expect(airkinoAgentDownloaderGateway.probe(config)).resolves.toBeUndefined()
  })

  it('reserves airkino_cloud with explicit unimplemented errors', async () => {
    await expect(airkinoCloudDownloaderGateway.submit(config, input)).rejects.toThrow('airkino_cloud')
    await expect(airkinoCloudDownloaderGateway.probe(config)).rejects.toThrow('airkino_cloud')
  })
})
