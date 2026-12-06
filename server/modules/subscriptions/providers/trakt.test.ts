import { describe, expect, it } from 'vitest'
import { createTraktGateway } from './trakt'

type Route = (init: RequestInit | undefined) => Response

function stubFetch(routes: Record<string, Route>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const route = routes[url.replace('https://api.trakt.tv', '')]
    return route ? route(init) : new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetcher, calls }
}

const config = { clientId: 'client-id', clientSecret: 'client-secret' }

describe('Trakt gateway', () => {
  it('starts and finishes the device sign-in', async () => {
    const statuses = [400, 429, 418, 410, 200]
    const { fetcher, calls } = stubFetch({
      '/oauth/device/code': () =>
        Response.json({
          device_code: 'device',
          user_code: 'CODE',
          verification_url: 'https://trakt.tv/activate',
          expires_in: 600,
          interval: 5,
        }),
      '/oauth/device/token': () => {
        const status = statuses.shift() as number
        return status === 200
          ? Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600, created_at: 1_800_000_000 })
          : new Response(null, { status })
      },
    })
    const trakt = createTraktGateway(config, fetcher)
    await expect(trakt.startDeviceLogin()).resolves.toEqual({
      deviceCode: 'device',
      userCode: 'CODE',
      verificationUrl: 'https://trakt.tv/activate',
      expiresIn: 600,
      interval: 5,
    })
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual({ client_id: 'client-id' })
    expect(new Headers(calls[0]?.init?.headers).get('trakt-api-key')).toBe('client-id')

    await expect(trakt.pollDeviceLogin('device')).resolves.toEqual({ status: 'pending' })
    await expect(trakt.pollDeviceLogin('device')).resolves.toEqual({ status: 'slow_down' })
    await expect(trakt.pollDeviceLogin('device')).resolves.toEqual({ status: 'denied' })
    await expect(trakt.pollDeviceLogin('device')).resolves.toEqual({ status: 'expired' })
    await expect(trakt.pollDeviceLogin('device')).resolves.toEqual({
      status: 'authorized',
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: new Date((1_800_000_000 + 3600) * 1000).toISOString() },
    })
    expect(JSON.parse(calls.at(-1)?.init?.body as string)).toEqual({
      code: 'device',
      client_id: 'client-id',
      client_secret: 'client-secret',
    })
  })

  it('refreshes tokens and reads the account', async () => {
    const { fetcher, calls } = stubFetch({
      '/oauth/token': () => Response.json({ access_token: 'a2', refresh_token: 'r2', expires_in: 60 }),
      '/users/settings': () =>
        Response.json({ user: { username: 'saltbo', name: '', images: { avatar: { full: 'https://img/a.png' } } } }),
    })
    const trakt = createTraktGateway(config, fetcher)
    await expect(trakt.refresh('r1')).resolves.toMatchObject({ accessToken: 'a2', refreshToken: 'r2' })
    expect(JSON.parse(calls[0]?.init?.body as string)).toMatchObject({
      refresh_token: 'r1',
      grant_type: 'refresh_token',
    })
    await expect(trakt.account('a2')).resolves.toEqual({
      username: 'saltbo',
      name: 'saltbo',
      avatarUrl: 'https://img/a.png',
    })
    expect(new Headers(calls[1]?.init?.headers).get('authorization')).toBe('Bearer a2')
  })

  it('reads the watchlist, the history and the member’s lists', async () => {
    const { fetcher } = stubFetch({
      '/sync/watchlist/movies': () =>
        Response.json([{ listed_at: '2026-01-01T00:00:00.000Z', type: 'movie', movie: { ids: { tmdb: 1 } } }]),
      '/sync/watchlist/shows': () =>
        Response.json([
          { listed_at: '2026-01-02T00:00:00.000Z', type: 'show', show: { ids: { tmdb: 2 } } },
          { type: 'show', show: { ids: { tmdb: null } } },
        ]),
      '/sync/watched/movies': () =>
        Response.json([{ last_watched_at: '2026-02-01T00:00:00.000Z', movie: { ids: { tmdb: 3 } } }]),
      '/sync/watched/shows?extended=full': () =>
        Response.json([
          {
            last_watched_at: '2026-03-01T00:00:00.000Z',
            show: { ids: { tmdb: 4 }, aired_episodes: 2 },
            seasons: [
              { number: 0, episodes: [{}] },
              { number: 1, episodes: [{}, {}] },
            ],
          },
          {
            last_watched_at: '2026-03-02T00:00:00.000Z',
            show: { ids: { tmdb: 5 }, aired_episodes: 10 },
            seasons: [{ number: 1, episodes: [{}] }],
          },
        ]),
      '/users/me/lists': () => Response.json([{ name: 'Favourites', ids: { trakt: 77 } }, { name: 'No id' }]),
      '/users/me/lists/77/items/movie,show': () =>
        Response.json([
          { type: 'movie', movie: { ids: { tmdb: 6 } }, listed_at: '2026-04-01T00:00:00.000Z' },
          { type: 'episode' },
        ]),
    })
    const library = await createTraktGateway(config, fetcher).library('token')
    expect(library).toEqual({
      watchlist: [
        { kind: 'movie', tmdbId: 1, at: '2026-01-01T00:00:00.000Z' },
        { kind: 'tv', tmdbId: 2, at: '2026-01-02T00:00:00.000Z' },
      ],
      watched: [
        { kind: 'movie', tmdbId: 3, at: '2026-02-01T00:00:00.000Z' },
        { kind: 'tv', tmdbId: 4, at: '2026-03-01T00:00:00.000Z' },
      ],
      inProgress: [{ kind: 'tv', tmdbId: 5, at: '2026-03-02T00:00:00.000Z' }],
      lists: [{ name: 'Favourites', items: [{ kind: 'movie', tmdbId: 6, at: '2026-04-01T00:00:00.000Z' }] }],
    })
  })

  it('reports an expired session and other failures', async () => {
    const unauthorized = createTraktGateway(
      config,
      stubFetch({ '/users/settings': () => new Response(null, { status: 401 }) }).fetcher,
    )
    await expect(unauthorized.account('t')).rejects.toThrow('Trakt session expired.')
    const failing = createTraktGateway(
      config,
      stubFetch({
        '/users/settings': () => new Response(null, { status: 500 }),
        '/oauth/device/code': () => new Response(null, { status: 403 }),
        '/oauth/device/token': () => new Response(null, { status: 500 }),
        '/oauth/token': () => new Response(null, { status: 401 }),
      }).fetcher,
    )
    await expect(failing.account('t')).rejects.toThrow('Trakt request failed: 500')
    await expect(failing.startDeviceLogin()).rejects.toThrow('403')
    await expect(failing.pollDeviceLogin('d')).rejects.toThrow('500')
    await expect(failing.refresh('r')).rejects.toThrow('Trakt session expired.')
  })
})
