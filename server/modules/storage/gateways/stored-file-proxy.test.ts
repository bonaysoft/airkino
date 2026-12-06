import { describe, expect, it, vi } from 'vitest'
import { createStoredFileProxy } from './stored-file-proxy'

describe('stored file proxy', () => {
  it('passes the range on with the authorization and returns the storage answer', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response('abcd', {
          status: 206,
          headers: { 'Content-Range': 'bytes 0-3/10', 'Content-Type': 'video/mp4', 'Set-Cookie': 'x=1' },
        }),
    )
    const proxy = createStoredFileProxy(fetchMock as unknown as typeof fetch)
    const response = await proxy.fetch(
      { url: 'https://drive.example.test/f?alt=media', headers: { Authorization: 'Bearer t' } },
      { method: 'GET', range: 'bytes=0-3' },
    )
    expect(response.status).toBe(206)
    expect(await response.text()).toBe('abcd')
    expect(response.headers.get('content-range')).toBe('bytes 0-3/10')
    expect(response.headers.get('set-cookie')).toBeNull()
    const sent = new Headers(fetchMock.mock.calls[0][1]?.headers)
    expect(sent.get('Authorization')).toBe('Bearer t')
    expect(sent.get('Range')).toBe('bytes=0-3')
  })

  it('answers a HEAD request without a body and sends no range when the player asked for none', async () => {
    const fetchMock = vi.fn(async () => new Response('ignored', { headers: { 'Content-Length': '10' } }))
    const proxy = createStoredFileProxy(fetchMock as unknown as typeof fetch)
    const response = await proxy.fetch({ url: 'https://drive.example.test/f', headers: {} }, { method: 'HEAD' })
    expect(response.body).toBeNull()
    expect(response.headers.get('content-length')).toBe('10')
    expect(new Headers((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit['headers']).has('Range')).toBe(false)
  })
})
