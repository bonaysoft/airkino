import { afterEach, describe, expect, it, vi } from 'vitest'
import { artistProfileProvider } from './artist-profile'

afterEach(() => vi.unstubAllGlobals())

const AIRMETA = 'https://airmeta.airkino.test/v1'
const sources = { deezer: `${AIRMETA}/deezer`, wikidata: `${AIRMETA}/wikidata`, wikipedia: `${AIRMETA}/wikipedia` }
const RADIOHEAD = { name: 'Radiohead', deezerIds: ['323887691', '399'], wikidataId: 'Q44190' }

function stubFetch(handler: (url: string) => Response) {
  const fetch = vi.fn(async (input: string | URL) => handler(input.toString()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function airmeta(url: string): Response {
  if (url.endsWith('/deezer/artist/399')) {
    return Response.json({ id: 399, name: 'Radiohead', nb_fan: 3000000, picture_xl: 'https://cdn/radiohead-xl.jpg' })
  }
  if (url.endsWith('/deezer/artist/323887691')) {
    return Response.json({ id: 323887691, name: 'Radiohead', nb_fan: 12, picture_xl: 'https://cdn/other-xl.jpg' })
  }
  if (url.endsWith('/wikidata/wiki/Special:EntityData/Q44190.json')) {
    return Response.json({ entities: { Q44190: { sitelinks: { enwiki: { title: 'Radiohead' } } } } })
  }
  if (url.endsWith('/wikipedia/page/summary/Radiohead')) {
    return Response.json({
      type: 'standard',
      extract: 'Radiohead are an English rock band formed in Abingdon, Oxfordshire, in 1985.',
      content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Radiohead' } },
    })
  }
  return new Response('not found', { status: 404 })
}

describe('artist profile', () => {
  it("reads the best-known linked Deezer artist's photo and the English Wikipedia summary through AirMeta", async () => {
    const fetch = stubFetch(airmeta)
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({
      photoUrl: 'https://cdn/radiohead-xl.jpg',
      biography: {
        summary: 'Radiohead are an English rock band formed in Abingdon, Oxfordshire, in 1985.',
        url: 'https://en.wikipedia.org/wiki/Radiohead',
      },
    })
    expect(fetch.mock.calls.every(([url]) => url.toString().startsWith(AIRMETA))).toBe(true)
  })

  it('searches Deezer by name when MusicBrainz links none, accepting only the exact name', async () => {
    const fetch = stubFetch((url) =>
      url.includes('/search/artist')
        ? Response.json({
            data: [
              { name: 'Radiohead Tribute', nb_fan: 9e6, picture_xl: 'https://cdn/tribute.jpg' },
              { name: 'radiohead', nb_fan: 10, picture_xl: 'https://cdn/radiohead.jpg' },
            ],
          })
        : airmeta(url),
    )
    const profile = await artistProfileProvider.profile(sources, { ...RADIOHEAD, deezerIds: [] })
    expect(profile.photoUrl).toBe('https://cdn/radiohead.jpg')
    expect(String(fetch.mock.calls[0][0])).toBe(`${AIRMETA}/deezer/search/artist?q=Radiohead&limit=5`)
  })

  it("skips Deezer's placeholder, a disambiguation page, and every source AirMeta does not list or cannot answer", async () => {
    stubFetch((url) => {
      if (url.includes('/deezer/')) {
        return Response.json({
          name: 'Radiohead',
          picture_xl: 'https://cdn-images.dzcdn.net/images/artist//1000x1000.jpg',
        })
      }
      if (url.includes('/wikipedia/'))
        return Response.json({ type: 'disambiguation', extract: 'Radiohead may refer to' })
      return airmeta(url)
    })
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({
      photoUrl: null,
      biography: null,
    })

    const fetch = stubFetch(() => {
      throw new TypeError('offline')
    })
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({
      photoUrl: null,
      biography: null,
    })
    fetch.mockClear()
    await expect(artistProfileProvider.profile({}, RADIOHEAD)).resolves.toEqual({ photoUrl: null, biography: null })
    expect(fetch).not.toHaveBeenCalled()
  })
})
