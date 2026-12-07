import { afterEach, describe, expect, it, vi } from 'vitest'
import { tvmazeAirTimes } from './tvmaze'

afterEach(() => vi.unstubAllGlobals())

const BASE = 'https://airmeta.app.test/api/mirrors/tvmaze'

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => handler(input.toString(), init))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('TVmaze air times', () => {
  it('finds the show from the lookup redirect and keys each episode air instant by season and number', async () => {
    const fetch = stubFetch((url, init) => {
      if (url === `${BASE}/lookup/shows?thetvdb=81189`) {
        expect(init?.redirect).toBe('manual')
        return new Response(null, { status: 301, headers: { Location: 'https://api.tvmaze.com/shows/169' } })
      }
      if (url === `${BASE}/shows/169/episodes`) {
        return Response.json([
          { season: 5, number: 14, airstamp: '2013-09-16T01:00:00+00:00' },
          { season: 5, number: 15, airstamp: null },
          { season: 0, number: null, airstamp: '2013-01-01T00:00:00+00:00' },
        ])
      }
      return new Response('not found', { status: 404 })
    })
    const times = await tvmazeAirTimes.airTimes(BASE, { tvdb: 81189, imdb: 'tt0903747' })
    expect([...times]).toEqual([['s5e14', '2013-09-16T01:00:00.000Z']])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('falls back to the IMDb lookup when TheTVDB finds nothing', async () => {
    stubFetch((url) => {
      if (url.includes('thetvdb=')) return new Response('not found', { status: 404 })
      if (url === `${BASE}/lookup/shows?imdb=tt0903747`) {
        return new Response(null, { status: 301, headers: { Location: 'https://api.tvmaze.com/shows/169' } })
      }
      return Response.json([{ season: 1, number: 1, airstamp: '2008-01-21T03:00:00+00:00' }])
    })
    const times = await tvmazeAirTimes.airTimes(BASE, { tvdb: 1, imdb: 'tt0903747' })
    expect(times.get('s1e1')).toBe('2008-01-21T03:00:00.000Z')
  })

  it('knows no times when TVmaze does not know the show or cannot be reached', async () => {
    stubFetch(() => new Response('not found', { status: 404 }))
    expect((await tvmazeAirTimes.airTimes(BASE, { tvdb: 1, imdb: null })).size).toBe(0)

    stubFetch(() => {
      throw new TypeError('offline')
    })
    expect((await tvmazeAirTimes.airTimes(BASE, { tvdb: 1, imdb: 'tt1' })).size).toBe(0)

    stubFetch((url) =>
      url.includes('/lookup/')
        ? new Response(null, { status: 301, headers: { Location: 'https://api.tvmaze.com/shows/7' } })
        : new Response('upstream down', { status: 502 }),
    )
    expect((await tvmazeAirTimes.airTimes(BASE, { tvdb: 1, imdb: null })).size).toBe(0)
  })
})
