import type { ConnectorConfig, DownloaderGateway } from '@server/usecases/ports'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aria2DownloaderGateway } from './aria2'
import { jsonResponse, stubFetch } from './test-support'

const config: ConnectorConfig = {
  endpoint: 'http://aria2.local/jsonrpc',
  credentials: { secret: 's3cret' },
  options: { dir: '/dl' },
}

// Bare 'movie'/'tv' categories are normalized automatically; resource categories
// like music arrive already namespaced as 'airkino:music'.
const input: Parameters<DownloaderGateway['submit']>[1] = {
  downloaderId: 'dl-1',
  uri: 'magnet:?xt=urn:btih:abc',
  sourceType: 'magnet',
  category: 'airkino:music',
  targetSubdirectory: 'Artist/Album',
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('aria2DownloaderGateway', () => {
  it('recognizes a retained task when addUri reports a duplicate stable GID', async () => {
    let gid = ''
    const calls = stubFetch((request) => {
      const body = JSON.parse(request.body ?? '{}')
      if (body.method === 'aria2.addUri') {
        gid = body.params.at(-1).gid
        return jsonResponse({ error: { message: 'GID is not unique' } })
      }
      expect(body).toMatchObject({ method: 'aria2.tellStatus', params: ['token:s3cret', gid, ['gid']] })
      return jsonResponse({ result: { gid } })
    })
    await expect(aria2DownloaderGateway.submit(config, input, 'stable-task-id')).resolves.toEqual({
      externalTaskId: expect.stringMatching(/^[0-9a-f]{16}$/),
    })
    expect(calls).toHaveLength(2)
  })

  it('submits addUri with the token, uri, and typed directory', async () => {
    const calls = stubFetch(() => jsonResponse({ result: 'gid-1' }))

    await aria2DownloaderGateway.submit(config, input, 'stable-task-id')

    expect(calls).toHaveLength(1)
    const payload = JSON.parse(calls[0].body ?? '')
    expect(payload.method).toBe('aria2.addUri')
    expect(payload.params).toEqual([
      'token:s3cret',
      ['magnet:?xt=urn:btih:abc'],
      { dir: '/dl/Music/Artist/Album', gid: expect.stringMatching(/^[0-9a-f]{16}$/) },
    ])
  })

  it('omits the token when no secret is configured', async () => {
    const calls = stubFetch(() => jsonResponse({ result: 'gid-1' }))

    await aria2DownloaderGateway.submit({ ...config, credentials: {} }, input)

    const payload = JSON.parse(calls[0].body ?? '')
    expect(payload.params[0]).toEqual(['magnet:?xt=urn:btih:abc'])
  })

  it('rejects when aria2 returns an error payload', async () => {
    stubFetch(() => jsonResponse({ error: { message: 'Unauthorized' } }))

    await expect(aria2DownloaderGateway.submit(config, input)).rejects.toThrow('aria2 rejected download: Unauthorized')
  })

  it('probes via getVersion with the token', async () => {
    const calls = stubFetch(() => jsonResponse({ result: { version: '1.37.0' } }))

    await aria2DownloaderGateway.probe(config)

    const payload = JSON.parse(calls[0].body ?? '')
    expect(payload.method).toBe('aria2.getVersion')
    expect(payload.params).toEqual(['token:s3cret'])
  })
})
