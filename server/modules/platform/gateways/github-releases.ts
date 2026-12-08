import type { LatestRelease } from '@shared/types/platform'
import { z } from 'zod'
import { normalizeVersion } from '../domain/version'
import type { ReleaseCatalog } from '../ports'

export const DEFAULT_RELEASES_API_URL = 'https://api.github.com/repos/bonaysoft/airtrove/releases/latest'

const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000
const FAILURE_TTL_MS = 15 * 60 * 1000
const TIMEOUT_MS = 5_000

interface CachedRelease {
  release: LatestRelease | null
  expiresAt: number
}

const cache = new Map<string, CachedRelease>()

export function resetReleaseCache() {
  cache.clear()
}

const releaseSchema = z.object({
  tag_name: z.string().trim().min(1),
  html_url: z.string().trim().min(1),
  body: z.string().nullable().optional(),
  published_at: z.string().nullable().optional(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
})

function parseRelease(payload: unknown): LatestRelease | null {
  const parsed = releaseSchema.safeParse(payload)
  if (!parsed.success || parsed.data.draft || parsed.data.prerelease) return null
  const { tag_name: tagName, html_url: url, body, published_at: publishedAt } = parsed.data
  return {
    version: normalizeVersion(tagName),
    tagName,
    url,
    notes: body?.trim() || null,
    publishedAt: publishedAt?.trim() || null,
  }
}

export function createGitHubReleases(
  apiUrl: string = DEFAULT_RELEASES_API_URL,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
): ReleaseCatalog {
  return {
    async latest(): Promise<LatestRelease | null> {
      const currentTime = now()
      const cached = cache.get(apiUrl)
      if (cached && cached.expiresAt > currentTime) return cached.release

      try {
        const response = await fetcher(apiUrl, {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'airtrove',
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        if (!response.ok) {
          cache.set(apiUrl, { release: null, expiresAt: currentTime + FAILURE_TTL_MS })
          return null
        }
        const release = parseRelease(await response.json())
        cache.set(apiUrl, {
          release,
          expiresAt: currentTime + (release ? SUCCESS_TTL_MS : FAILURE_TTL_MS),
        })
        return release
      } catch {
        cache.set(apiUrl, { release: null, expiresAt: currentTime + FAILURE_TTL_MS })
        return null
      }
    },
  }
}
