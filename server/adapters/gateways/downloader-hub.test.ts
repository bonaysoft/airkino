import { describe, expect, it, vi } from 'vitest'
import { createDownloaderHubGateway } from './downloader-hub'

function mockNamespace(handler: (request: Request) => Promise<Response>) {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    return handler(request)
  })
  return {
    fetch,
    namespace: {
      idFromName: (name: string) => ({ toString: () => name }),
      get: () => ({ fetch }),
    } as unknown as DurableObjectNamespace,
  }
}

describe('createDownloaderHubGateway', () => {
  it('reads status, assigns tasks, cancels, and aborts over DO stub fetch', async () => {
    const { namespace } = mockNamespace(async (request) => {
      const { pathname } = new URL(request.url)
      if (pathname === '/status') {
        return Response.json({
          online: true,
          connectionCount: 1,
          connectedAt: '2026-11-30T00:00:00.000Z',
          lastSeenAt: '2026-11-30T00:01:00.000Z',
          agentVersion: '1.0.0',
        })
      }
      if (pathname === '/dispatch') return Response.json({ delivered: true, queued: false })
      if (pathname === '/cancel' || pathname === '/abort') return Response.json({ delivered: true })
      return new Response('not found', { status: 404 })
    })

    const hub = createDownloaderHubGateway(namespace)
    expect(await hub.getStatus('dl-1')).toMatchObject({ online: true, agentVersion: '1.0.0' })
    expect(
      await hub.assignTask('dl-1', {
        type: 'task.assign',
        downloadId: 'd-1',
        storageId: 's-1',
        uploadToken: 'tok',
        uploadBaseUrl: 'https://airkino.test/api/downloads/d-1/uploads',
        resource: { sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:123' },
        issuedAt: 1,
      }),
    ).toEqual({ delivered: true, queued: false })
    expect(await hub.cancelTask('dl-1', 'd-1', 'stop')).toEqual({ delivered: true })
    expect(await hub.abortTask('dl-1', 'd-1', 'abort')).toEqual({ delivered: true })
  })

  it('handles non-ok DO responses', async () => {
    const { namespace } = mockNamespace(async () => new Response('boom', { status: 500 }))
    const hub = createDownloaderHubGateway(namespace)

    expect(await hub.getStatus('dl-1')).toMatchObject({ online: false, connectionCount: 0 })
    await expect(
      hub.assignTask('dl-1', {
        type: 'task.assign',
        downloadId: 'd-1',
        storageId: 's-1',
        uploadToken: 'tok',
        uploadBaseUrl: 'https://airkino.test/api/downloads/d-1/uploads',
        resource: { sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:123' },
        issuedAt: 1,
      }),
    ).rejects.toThrow('DownloaderHub dispatch failed')
    await expect(hub.cancelTask('dl-1', 'd-1')).rejects.toThrow('DownloaderHub cancel failed')
    await expect(hub.abortTask('dl-1', 'd-1')).rejects.toThrow('DownloaderHub abort failed')
  })
})
