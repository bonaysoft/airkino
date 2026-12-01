import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMetadataCloud, resetMetadataCloudListings } from './metadata-cloud'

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

describe('Airkino cloud metadata mirror', () => {
  it('is absent when no cloud is configured', () => {
    expect(createMetadataCloud({})).toBeUndefined()
  })

  it('mirrors each provider under /v1/{provider} and lists the providers the cloud names', async () => {
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud({ origin: 'https://metadata.airkino.test' }, fetch)

    expect(cloud?.baseUrl('tmdb')).toBe('https://metadata.airkino.test/v1/tmdb')
    expect(cloud?.baseUrl('coverartarchive')).toBe('https://metadata.airkino.test/v1/coverartarchive')
    await expect(cloud?.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledWith('https://metadata.airkino.test/v1/providers', {
      headers: { Accept: 'application/json' },
    })
  })

  it('reads the listing once per ten minutes', async () => {
    let now = 0
    const fetch = vi.fn(async () => Response.json(listing))
    const cloud = createMetadataCloud({ origin: 'https://metadata.airkino.test' }, fetch, () => now)

    await cloud?.providers()
    now = 9 * 60 * 1000
    await cloud?.providers()
    expect(fetch).toHaveBeenCalledTimes(1)
    now = 11 * 60 * 1000
    await cloud?.providers()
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
    const cloud = createMetadataCloud({ origin: 'https://metadata.airkino.test' }, fetch, () => now)

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(cloud?.providers()).resolves.toEqual([])
      await expect(cloud?.providers()).resolves.toEqual([])
      now += 61 * 1000
    }
    await expect(cloud?.providers()).resolves.toEqual(['tmdb', 'musicbrainz'])
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('mirrors only TMDB, at the deprecated base URL, when only that is configured', async () => {
    const fetch = vi.fn()
    const cloud = createMetadataCloud({ legacyTmdbBaseUrl: 'https://cloud.example/tmdb/3' }, fetch)

    expect(cloud?.baseUrl('tmdb')).toBe('https://cloud.example/tmdb/3')
    expect(cloud?.baseUrl('musicbrainz')).toBeUndefined()
    await expect(cloud?.providers()).resolves.toEqual(['tmdb'])
    expect(fetch).not.toHaveBeenCalled()
  })
})
