import { MetadataBusyError } from '@server/kernel/errors'
import { MEDIA_SOURCE_KINDS, METADATA_ADDON_IDS } from '@shared/types/metadata'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { METADATA_PROVIDER_SOURCES } from '../usecases/addon-state'
import {
  AIRMETA_ORIGIN,
  createMetadataCloud,
  metadataBusyError,
  PROVIDER_IDS,
  resetMetadataCloudListings,
} from './metadata-cloud'

afterEach(() => {
  resetMetadataCloudListings()
  vi.restoreAllMocks()
})

const listing = {
  items: [
    { id: 'tmdb', name: 'TMDB', basePath: '/api/mirrors/tmdb' },
    { id: 'musicbrainz', name: 'MusicBrainz', basePath: '/api/mirrors/musicbrainz' },
    { id: 'somethingnew', name: 'Not known to Airtrove', basePath: '/api/mirrors/somethingnew' },
  ],
}

describe('AirMeta', () => {
  it('reads the built-in AirMeta origin by default', () => {
    expect(AIRMETA_ORIGIN).toBe('https://airmeta.tftt.cc')
    expect(createMetadataCloud().baseUrl('tmdb')).toBe('https://airmeta.tftt.cc/api/mirrors/tmdb')
  })

  it('mirrors each provider under /api/mirrors/{provider} and lists the providers the cloud names', async () => {
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.app.test', fetch)

    expect(cloud.baseUrl('tmdb')).toBe('https://metadata.app.test/api/mirrors/tmdb')
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledWith('https://metadata.app.test/api/mirrors/providers', {
      headers: { Accept: 'application/json' },
    })
  })

  it('reads the listing once per ten minutes', async () => {
    let now = 0
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, () => now)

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
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, () => now)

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
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, () => 0, { cacheListing: false })

    await expect(cloud.providers()).resolves.toEqual([])
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    await expect(cloud.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledTimes(3)
    const cached = createMetadataCloud(
      'https://metadata.app.test',
      vi.fn(async () => Response.json({ items: [] })),
    )
    await expect(cached.providers()).resolves.toEqual([])
  })

  it('reads many paths in one batch per fifty, in order, and treats a missing answer as a failure', async () => {
    const bodies: unknown[] = []
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      bodies.push(body)
      const responses = body.requests.map(({ path }) => ({ status: 200, etag: null, maxAge: 0, body: { path } }))
      return Response.json({ responses: responses.length === 50 ? responses : responses.slice(1) }, { status: 201 })
    })
    const cloud = createMetadataCloud('https://metadata.app.test', fetch)
    const reads = Array.from({ length: 52 }, (_, index) => ({
      provider: 'musicbrainz' as const,
      path: `artist/${index}`,
    }))

    const answers = await cloud.batch(reads)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0]?.[0]).toBe('https://metadata.app.test/api/lookup/batch-reads')
    expect(bodies[1]).toEqual({
      requests: [{ path: '/api/mirrors/musicbrainz/artist/50' }, { path: '/api/mirrors/musicbrainz/artist/51' }],
    })
    expect(answers[0]).toEqual({ status: 200, body: { path: '/api/mirrors/musicbrainz/artist/0' } })
    expect(answers[50]).toEqual({ status: 200, body: { path: '/api/mirrors/musicbrainz/artist/51' } })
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
      return Response.json(
        { responses: body.requests.map(({ path }) => ({ status: 200, body: { path } })) },
        { status: 201 },
      )
    })
    const cloud = createMetadataCloud('https://metadata.app.test', fetch)
    const reads = Array.from({ length: 120 }, (_, index) => ({
      provider: 'musicbrainz' as const,
      path: `artist/${index}`,
    }))

    const answers = await cloud.batch(reads)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(answers).toHaveLength(120)
    expect(answers[49]).toEqual({ status: 200, body: { path: '/api/mirrors/musicbrainz/artist/49' } })
    expect(answers[50]).toEqual({ status: 429, body: null, unanswered: true, retryAfterSeconds: 60 })
    expect(answers[99]).toEqual({ status: 429, body: null, unanswered: true, retryAfterSeconds: 60 })
    expect(answers[100]).toEqual({ status: 502, body: null, unanswered: true })
  })

  it('gives up on a batch after the time its caller allows, leaving its reads unanswered', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)),
        ),
    )
    const cloud = createMetadataCloud('https://metadata.app.test', fetch)
    await expect(cloud.batch([{ provider: 'ids', path: 'douban/film/1' }], { timeoutMs: 20 })).resolves.toEqual([
      { status: 502, body: null, unanswered: true },
    ])
  })
})

describe('AirMeta saying it is busy', () => {
  const reads = [
    { provider: 'tmdb', path: 'movie/1' },
    { provider: 'tmdb', path: 'movie/2' },
  ] as const

  it('a refused batch reports the Retry-After it named', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onBusy = vi.fn()
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '90' } }))
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, Date.now, { onBusy })
    expect(await cloud.batch([...reads])).toEqual([
      { status: 429, body: null, unanswered: true, retryAfterSeconds: 90 },
      { status: 429, body: null, unanswered: true, retryAfterSeconds: 90 },
    ])
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(90)
  })

  it('a 429 inside a batch reports a minute, and the other answers come back intact', async () => {
    const onBusy = vi.fn()
    const fetch = vi.fn(async () =>
      Response.json(
        {
          responses: [
            { status: 200, body: { id: 1 } },
            { status: 429, body: { status: 429 } },
          ],
        },
        { status: 201 },
      ),
    )
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, Date.now, { onBusy })
    expect(await cloud.batch([...reads])).toEqual([
      { status: 200, body: { id: 1 } },
      { status: 429, body: { status: 429 }, retryAfterSeconds: 60 },
    ])
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(60)
  })

  it('a batch refused for another reason answers without a cooldown', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onBusy = vi.fn()
    const fetch = vi.fn(async () => new Response(null, { status: 500 }))
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, Date.now, { onBusy })
    expect(await cloud.batch([...reads])).toEqual([
      { status: 500, body: null, unanswered: true },
      { status: 500, body: null, unanswered: true },
    ])
    expect(onBusy).not.toHaveBeenCalled()
  })

  it('takes a refusal as a cooldown only when it comes from the cloud itself', async () => {
    const elsewhere = new Response(null, { status: 429, headers: { 'Retry-After': '45' } })
    Object.defineProperty(elsewhere, 'url', { value: 'https://elsewhere.test/api/mirrors/providers' })
    const skipped = vi.fn()
    const away = createMetadataCloud('https://away.test', async () => elsewhere, Date.now, { onBusy: skipped })
    expect(await away.providers()).toEqual([])
    expect(skipped).not.toHaveBeenCalled()

    const own = new Response(null, { status: 429, headers: { 'Retry-After': '45' } })
    Object.defineProperty(own, 'url', { value: 'https://own.test/api/mirrors/providers' })
    const onBusy = vi.fn()
    const cloud = createMetadataCloud('https://own.test', async () => own, Date.now, { onBusy })
    expect(await cloud.providers()).toEqual([])
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(45)
  })

  it('reports nothing when AirMeta answered every read', async () => {
    const onBusy = vi.fn()
    const fetch = vi.fn(async () =>
      Response.json({ responses: [{ status: 200, body: {} }, { status: 404 }] }, { status: 201 }),
    )
    await createMetadataCloud('https://metadata.app.test', fetch, Date.now, { onBusy }).batch([...reads])
    expect(onBusy).not.toHaveBeenCalled()
  })

  it('turns a direct 429 into the busy error, a minute when Retry-After is missing', async () => {
    expect(await metadataBusyError(new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))).toEqual(
      new MetadataBusyError(30),
    )
    expect((await metadataBusyError(new Response(null, { status: 429 })))?.retryAfterSeconds).toBe(60)
    expect(await metadataBusyError(new Response(null, { status: 503 }))).toBeNull()
  })

  it('caps a long Retry-After at fifteen minutes', async () => {
    const response = new Response(null, { status: 429, headers: { 'Retry-After': '999999' } })
    expect((await metadataBusyError(response))?.retryAfterSeconds).toBe(900)
  })

  it('keeps the last listing across a 429 and reports the cooldown', async () => {
    let now = 0
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(listing))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '45' } }))
    const onBusy = vi.fn()
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, () => now, { onBusy })
    expect(await cloud.providers()).toEqual(['tmdb', 'musicbrainz'])
    now += 10 * 60_000
    expect(await cloud.providers()).toEqual(['tmdb', 'musicbrainz'])
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(45)
  })

  it("shares one listing read among one request's callers that ask at the same time", async () => {
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud('https://metadata.app.test', fetch, Date.now, { cacheListing: false })
    const lists = await Promise.all([cloud.providers(), cloud.providers(), cloud.providers()])
    expect(lists).toEqual([
      ['tmdb', 'musicbrainz'],
      ['tmdb', 'musicbrainz'],
      ['tmdb', 'musicbrainz'],
    ])
    expect(fetch).toHaveBeenCalledOnce()
  })
})

describe('AirMeta refusing a read for its own upstream [spec: metadata/busy-pauses-background-work]', () => {
  const refusal = (problem: string, retryAfter?: string) =>
    Response.json(
      { type: `https://airmeta.tftt.cc/problems/${problem}`, title: 'Upstream busy', status: 503 },
      {
        status: 503,
        headers: { 'Content-Type': 'application/problem+json', ...(retryAfter ? { 'Retry-After': retryAfter } : {}) },
      },
    )

  it('reads an upstream-busy answer as busy, for the time it names', async () => {
    expect(await metadataBusyError(refusal('upstream-busy', '1'))).toEqual(new MetadataBusyError(1))
    expect((await metadataBusyError(refusal('upstream-busy')))?.retryAfterSeconds).toBe(60)
  })

  it('leaves a 503 that names another problem, or none at all, for the caller', async () => {
    expect(await metadataBusyError(refusal('resource-unavailable'))).toBeNull()
    expect(await metadataBusyError(Response.json({ type: 503 }, { status: 503 }))).toBeNull()
    expect(
      await metadataBusyError(Response.json({ type: 'https://airmeta.tftt.cc/problems/upstream-busy' })),
    ).toBeNull()
  })
})

describe('the providers AirMeta is read for', () => {
  it('each has a row on Admin › Metadata › Sources [spec: metadata/source-listed-before-use]', () => {
    const rows = new Set<string>([...MEDIA_SOURCE_KINDS, ...METADATA_ADDON_IDS])
    expect(Object.keys(METADATA_PROVIDER_SOURCES).sort()).toEqual(
      PROVIDER_IDS.filter((provider) => provider !== 'doubanbook').sort(),
    )
    for (const provider of PROVIDER_IDS) {
      if (provider !== 'doubanbook') expect(rows).toContain(METADATA_PROVIDER_SOURCES[provider])
    }
  })
})

describe("AirMeta's own services", () => {
  it('reads /api/lookup/id-mappings through the batch endpoint like a mirrored provider', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ responses: [{ status: 200, body: { musicbrainz: null } }] }, { status: 201 }),
    )
    const cloud = createMetadataCloud('https://metadata.app.test', fetch)
    await expect(cloud.batch([{ provider: 'ids', path: 'deezer/track/3135556' }])).resolves.toEqual([
      { status: 200, body: { musicbrainz: null } },
    ])
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      requests: [{ path: '/api/lookup/id-mappings/deezer/track/3135556' }],
    })
  })
})
