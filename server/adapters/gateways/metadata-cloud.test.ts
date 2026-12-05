import { METADATA_PROVIDER_SOURCES } from '@server/usecases/metadata-addon-state'
import { MEDIA_SOURCE_KINDS, METADATA_ADDON_IDS } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AIRMETA_ORIGIN, createMetadataCloud, PROVIDER_IDS, resetMetadataCloudListings } from './metadata-cloud'

afterEach(() => {
  resetMetadataCloudListings()
  vi.restoreAllMocks()
})

const listing = {
  providers: [
    { id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' },
    { id: 'musicbrainz', name: 'MusicBrainz', basePath: '/v1/musicbrainz' },
    { id: 'somethingnew', name: 'Not known to Airkino', basePath: '/v1/somethingnew' },
  ],
}

describe('AirMeta', () => {
  it('reads the built-in AirMeta origin by default', () => {
    expect(AIRMETA_ORIGIN).toBe('https://airmeta.tftt.cc')
    expect(createMetadataCloud().baseUrl('tmdb')).toBe('https://airmeta.tftt.cc/v1/tmdb')
  })

  it('mirrors each provider under /v1/{provider} and lists the providers the cloud names', async () => {
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch)

    expect(cloud.baseUrl('tmdb')).toBe('https://metadata.airkino.test/v1/tmdb')
    expect(cloud.baseUrl('coverartarchive')).toBe('https://metadata.airkino.test/v1/coverartarchive')
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledWith('https://metadata.airkino.test/v1/providers', {
      headers: { Accept: 'application/json' },
    })
  })

  it('reads the listing once per ten minutes', async () => {
    let now = 0
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch, () => now)

    await cloud.providers()
    now = 9 * 60 * 1000
    await cloud.providers()
    expect(fetch).toHaveBeenCalledTimes(1)
    now = 11 * 60 * 1000
    await cloud.providers()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('lists nothing while the cloud cannot be read, and asks again after a minute', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let now = 0
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }))
      .mockResolvedValue(Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch, () => now)

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(cloud.providers()).resolves.toEqual([])
      await expect(cloud.providers()).resolves.toEqual([])
      now += 61 * 1000
    }
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('asks again on every read when the listing is not cached, whether or not the cloud answered', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch, () => 0, { cacheListing: false })

    await expect(cloud.providers()).resolves.toEqual([])
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledTimes(3)
    // Nothing was kept for a cached reader of the same origin.
    const cached = createMetadataCloud(
      'https://metadata.airkino.test',
      vi.fn(async () => Response.json({ providers: [] })),
    )
    await expect(cached.providers()).resolves.toEqual([])
  })

  it('reads many paths in one batch per fifty, in order, and treats a missing answer as a failure', async () => {
    const bodies: unknown[] = []
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      bodies.push(body)
      const responses = body.requests.map(({ path }) => ({ status: 200, etag: null, maxAge: 0, body: { path } }))
      return Response.json({ responses: responses.length === 50 ? responses : responses.slice(1) })
    })
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch)
    const reads = Array.from({ length: 52 }, (_, index) => ({ provider: 'deezer' as const, path: `artist/${index}` }))

    const answers = await cloud.batch(reads)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0]?.[0]).toBe('https://metadata.airkino.test/v1/batch')
    expect(bodies[1]).toEqual({ requests: [{ path: '/v1/deezer/artist/50' }, { path: '/v1/deezer/artist/51' }] })
    expect(answers[0]).toEqual({ status: 200, body: { path: '/v1/deezer/artist/0' } })
    expect(answers[50]).toEqual({ status: 200, body: { path: '/v1/deezer/artist/51' } })
    expect(answers[51]).toEqual({ status: 502, body: null })
  })

  it('fails only the reads of a batch AirMeta refuses or never answers, keeping the rest', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let call = 0
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      call += 1
      if (call === 2) return new Response('budget spent', { status: 429 })
      if (call === 3) throw new Error('offline')
      const body = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      return Response.json({ responses: body.requests.map(({ path }) => ({ status: 200, body: { path } })) })
    })
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch)
    const reads = Array.from({ length: 120 }, (_, index) => ({ provider: 'deezer' as const, path: `artist/${index}` }))

    const answers = await cloud.batch(reads)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(answers).toHaveLength(120)
    expect(answers[49]).toEqual({ status: 200, body: { path: '/v1/deezer/artist/49' } })
    expect(answers[50]).toEqual({ status: 429, body: null })
    expect(answers[99]).toEqual({ status: 429, body: null })
    expect(answers[100]).toEqual({ status: 502, body: null })
  })
})

describe('the providers AirMeta is read for', () => {
  it('each has a row on Admin › Metadata › Sources', () => {
    const rows = new Set<string>([...MEDIA_SOURCE_KINDS, ...METADATA_ADDON_IDS])
    expect(Object.keys(METADATA_PROVIDER_SOURCES).sort()).toEqual([...PROVIDER_IDS].sort())
    for (const provider of PROVIDER_IDS) expect(rows).toContain(METADATA_PROVIDER_SOURCES[provider])
  })
})

describe("AirMeta's own services", () => {
  it('reads /v1/ids through the batch endpoint like a mirrored provider', async () => {
    const fetch = vi.fn(async () => Response.json({ responses: [{ status: 200, body: { musicbrainz: null } }] }))
    const cloud = createMetadataCloud('https://metadata.airkino.test', fetch)
    await expect(cloud.batch([{ provider: 'ids', path: 'deezer/track/3135556' }])).resolves.toEqual([
      { status: 200, body: { musicbrainz: null } },
    ])
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ requests: [{ path: '/v1/ids/deezer/track/3135556' }] })
  })
})
