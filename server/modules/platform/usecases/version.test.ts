import { UPSTREAM_REPOSITORY_URL } from '@shared/version'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGitHubReleases, resetReleaseCache } from '../gateways/github-releases'
import { getInstanceVersion } from './version'

afterEach(() => {
  resetReleaseCache()
})

describe('getInstanceVersion', () => {
  it('marks an update available when the latest release is newer than current', async () => {
    const result = await getInstanceVersion(
      {
        releases: {
          latest: async () => ({
            version: '1.2.0',
            tagName: 'v1.2.0',
            url: 'https://github.com/bonaysoft/airtrove/releases/tag/v1.2.0',
            notes: 'Added onboarding and update notices.',
            publishedAt: '2026-12-08T00:00:00Z',
          }),
        },
      },
      'v1.0.0',
      'abc1234',
    )

    expect(result).toEqual({
      current: '1.0.0',
      commit: 'abc1234',
      updateAvailable: true,
      latest: {
        version: '1.2.0',
        tagName: 'v1.2.0',
        url: 'https://github.com/bonaysoft/airtrove/releases/tag/v1.2.0',
        notes: 'Added onboarding and update notices.',
        publishedAt: '2026-12-08T00:00:00Z',
      },
      repositoryUrl: UPSTREAM_REPOSITORY_URL,
    })
  })

  it('reports no update when current matches or exceeds latest, or when no release catalog is available', async () => {
    const upToDate = await getInstanceVersion(
      {
        releases: {
          latest: async () => ({
            version: '1.0.0',
            tagName: 'v1.0.0',
            url: 'https://github.com/bonaysoft/airtrove/releases/tag/v1.0.0',
            notes: null,
            publishedAt: null,
          }),
        },
      },
      '1.0.0',
      null,
    )
    expect(upToDate.updateAvailable).toBe(false)

    const withoutCatalog = await getInstanceVersion({}, '1.0.0', null)
    expect(withoutCatalog.updateAvailable).toBe(false)
    expect(withoutCatalog.latest).toBeNull()
  })
})

describe('createGitHubReleases', () => {
  it('caches a valid release for 6 hours, clears on reset, and re-fetches after expiry', async () => {
    let clock = 1_000_000
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://releases.test/latest')
      expect(init?.headers).toEqual({ Accept: 'application/vnd.github+json', 'User-Agent': 'airtrove' })
      return new Response(
        JSON.stringify({
          tag_name: ' v1.3.0 ',
          html_url: ' https://github.com/bonaysoft/airtrove/releases/tag/v1.3.0 ',
          body: '  Release notes  ',
          published_at: '2026-12-08T01:00:00Z',
          draft: false,
          prerelease: false,
        }),
        { status: 200 },
      )
    })

    const catalog = createGitHubReleases(
      'https://releases.test/latest',
      fetcher as unknown as typeof fetch,
      () => clock,
    )
    const first = await catalog.latest()
    const second = await catalog.latest()

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(first).toEqual({
      version: '1.3.0',
      tagName: 'v1.3.0',
      url: 'https://github.com/bonaysoft/airtrove/releases/tag/v1.3.0',
      notes: 'Release notes',
      publishedAt: '2026-12-08T01:00:00Z',
    })
    expect(second).toEqual(first)

    resetReleaseCache()
    await catalog.latest()
    expect(fetcher).toHaveBeenCalledTimes(2)

    clock += 6 * 60 * 60 * 1000
    await catalog.latest()
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('ignores non-ok responses, drafts, prereleases, invalid payloads, and network errors, caching null for 15 minutes', async () => {
    let clock = 1_000_000
    const responses: Array<() => Promise<Response>> = [
      async () => new Response(JSON.stringify({ tag_name: 'v9.0.0', html_url: 'https://x' }), { status: 404 }),
      async () => {
        throw new Error('network down')
      },
      async () =>
        new Response(JSON.stringify({ tag_name: 'v2.0.0', html_url: 'https://x', draft: true }), { status: 200 }),
      async () =>
        new Response(JSON.stringify({ tag_name: 'v2.0.0-rc.1', html_url: 'https://x', prerelease: true }), {
          status: 200,
        }),
      async () => new Response(JSON.stringify({ tag_name: '  ', html_url: 'https://x' }), { status: 200 }),
      async () => new Response(JSON.stringify({ tag_name: 'v2.0.0', html_url: '  ' }), { status: 200 }),
      async () =>
        new Response(JSON.stringify({ tag_name: 'v2.0.0', html_url: 'https://x', body: null, published_at: null }), {
          status: 200,
        }),
    ]
    let index = 0
    const fetcher = vi.fn(() => responses[index++]())
    const catalog = createGitHubReleases(
      'https://releases.test/errors',
      fetcher as unknown as typeof fetch,
      () => clock,
    )

    for (let i = 0; i < 6; i++) {
      expect(await catalog.latest()).toBeNull()
      expect(await catalog.latest()).toBeNull()
      expect(fetcher).toHaveBeenCalledTimes(i + 1)
      clock += 15 * 60 * 1000
    }

    expect(await catalog.latest()).toEqual({
      version: '2.0.0',
      tagName: 'v2.0.0',
      url: 'https://x',
      notes: null,
      publishedAt: null,
    })
  })
})
