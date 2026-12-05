import { afterEach, describe, expect, it, vi } from 'vitest'
import { artistProfileProvider } from './artist-profile'

afterEach(() => vi.unstubAllGlobals())

const AIRMETA = 'https://airmeta.airkino.test/v1'
const sources = { wikidata: `${AIRMETA}/wikidata`, wikipedia: `${AIRMETA}/wikipedia` }
const RADIOHEAD = { wikidataId: 'Q44190' }

function stubFetch(handler: (url: string) => Response) {
  const fetch = vi.fn(async (input: string | URL) => handler(input.toString()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function airmeta(url: string): Response {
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
  it('reads the English Wikipedia summary of the article Wikidata links, through AirMeta', async () => {
    const fetch = stubFetch(airmeta)
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({
      biography: {
        summary: 'Radiohead are an English rock band formed in Abingdon, Oxfordshire, in 1985.',
        url: 'https://en.wikipedia.org/wiki/Radiohead',
      },
    })
    expect(fetch.mock.calls.every(([url]) => url.toString().startsWith(AIRMETA))).toBe(true)
  })

  it('skips a disambiguation page, and every source AirMeta does not list or cannot answer', async () => {
    stubFetch((url) =>
      url.includes('/wikipedia/')
        ? Response.json({ type: 'disambiguation', extract: 'Radiohead may refer to' })
        : airmeta(url),
    )
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({ biography: null })

    const fetch = stubFetch(() => {
      throw new TypeError('offline')
    })
    await expect(artistProfileProvider.profile(sources, RADIOHEAD)).resolves.toEqual({ biography: null })
    fetch.mockClear()
    await expect(artistProfileProvider.profile({}, RADIOHEAD)).resolves.toEqual({ biography: null })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('author profile', () => {
  it("reads a person's Wikipedia summary and the Douban ids their Wikidata item holds [spec: books/author-page]", async () => {
    stubFetch((url) => {
      if (url.endsWith('/wikidata/wiki/Special:EntityData/Q607588.json')) {
        return Response.json({
          entities: {
            Q607588: {
              sitelinks: { enwiki: { title: 'Liu Cixin' } },
              claims: {
                P6441: [
                  { mainsnak: { datavalue: { value: '4561353' } } },
                  { mainsnak: { datavalue: { value: '27484095' } } },
                  { mainsnak: {} },
                ],
              },
            },
          },
        })
      }
      if (url.endsWith('/wikipedia/page/summary/Liu_Cixin')) {
        return Response.json({
          type: 'standard',
          extract: 'Liu Cixin is a Chinese science fiction writer.',
          content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Liu_Cixin' } },
        })
      }
      return new Response('not found', { status: 404 })
    })
    await expect(artistProfileProvider.person(sources, 'Q607588')).resolves.toEqual({
      biography: {
        summary: 'Liu Cixin is a Chinese science fiction writer.',
        url: 'https://en.wikipedia.org/wiki/Liu_Cixin',
      },
      doubanIds: ['4561353', '27484095'],
    })
  })

  it('reads nothing while AirMeta does not list Wikidata', async () => {
    const fetch = stubFetch(() => new Response('', { status: 500 }))
    await expect(artistProfileProvider.person({}, 'Q607588')).resolves.toEqual({ biography: null, doubanIds: [] })
    expect(fetch).not.toHaveBeenCalled()
  })
})
