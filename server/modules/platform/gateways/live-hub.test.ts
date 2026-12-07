// [rule: airkino/live-events-follow-writes]
import { describe, expect, it, vi } from 'vitest'
import { createLiveHubGateway } from './live-hub'

function namespace(response: Response) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => response)
  const ns = {
    idFromName: vi.fn((name: string) => ({ name })),
    get: vi.fn(() => ({ fetch })),
  } as unknown as DurableObjectNamespace
  return { ns, fetch }
}

describe('createLiveHubGateway', () => {
  it('posts the event and its audience to the one LiveHub and returns how many heard it', async () => {
    const { ns, fetch } = namespace(Response.json({ listeners: 2 }))

    const result = await createLiveHubGateway(ns).publish({ type: 'request.changed' }, 'members')

    expect(result).toEqual({ listeners: 2 })
    expect(ns.idFromName).toHaveBeenCalledWith('live')
    expect(fetch.mock.calls[0]?.[0]).toBe('https://live-hub.internal/publish')
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      event: { type: 'request.changed' },
      audience: 'members',
    })
  })

  it('fails when the LiveHub does not accept the event', async () => {
    const { ns } = namespace(new Response('no', { status: 500 }))

    await expect(createLiveHubGateway(ns).publish({ type: 'request.changed' }, 'members')).rejects.toThrow('HTTP 500')
  })
})
