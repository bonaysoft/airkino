// Public lists a member follows by link: Letterboxd (list and film pages) and MDBList (a list's
// /json export). TMDB lists go through the TMDB provider.

import type { TmdbTitleRef } from '@server/modules/metadata'
import type { ImportListEntry, ImportListFetcher } from '@server/usecases/ports'

const BROWSER_HEADERS = {
  Accept: 'text/html,application/xhtml+xml,application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
}
/** Letterboxd shows 100 films a page; 30 pages is far beyond any list people follow. */
const LETTERBOXD_MAX_PAGES = 30

export function createImportListFetcher(fetcher: typeof fetch = fetch): ImportListFetcher {
  async function text(url: string, init?: RequestInit): Promise<string> {
    const response = await fetcher(url, { ...init, headers: { ...BROWSER_HEADERS, ...init?.headers } })
    if (response.status === 404) throw new Error('The list was not found. Is it public?')
    if (!response.ok) throw new Error(`The list could not be read (${response.status}).`)
    return response.text()
  }

  async function letterboxd(externalId: string) {
    const [user, slug] = externalId.split('/')
    const base =
      slug === 'watchlist'
        ? `https://letterboxd.com/${user}/watchlist/`
        : `https://letterboxd.com/${user}/list/${slug}/`
    let title = ''
    const entries: ImportListEntry[] = []
    for (let page = 1; page <= LETTERBOXD_MAX_PAGES; page += 1) {
      const html = await text(page === 1 ? base : `${base}page/${page}/`)
      if (page === 1) title = metaTitle(html) ?? externalId
      const slugs = [...html.matchAll(/data-(?:item|film)-slug="([^"]+)"/g)].map((match) => match[1] as string)
      for (const film of new Set(slugs)) entries.push({ type: 'letterboxd', slug: film })
      if (slugs.length === 0 || !html.includes(`/page/${page + 1}/`)) break
    }
    return { title, entries }
  }

  async function mdblist(externalId: string) {
    const base = `https://mdblist.com/lists/${externalId}`
    const [html, json] = await Promise.all([text(base), text(`${base}/json`)])
    const items = JSON.parse(json) as Array<{ id?: number; mediatype?: string }>
    if (!Array.isArray(items)) throw new Error('The list could not be read.')
    const title = metaTitle(html)?.replace(/, a list by .*$/, '') ?? externalId
    return {
      title,
      entries: items.flatMap((item): ImportListEntry[] => {
        const kind = item.mediatype === 'movie' ? 'movie' : item.mediatype === 'show' ? 'tv' : null
        return kind && item.id ? [{ type: 'tmdb', kind, tmdbId: item.id }] : []
      }),
    }
  }

  return {
    fetch(provider, externalId) {
      if (provider === 'letterboxd') return letterboxd(externalId)
      return mdblist(externalId)
    },

    async resolveLetterboxdFilm(slug: string): Promise<TmdbTitleRef | null> {
      const html = await text(`https://letterboxd.com/film/${encodeURIComponent(slug)}/`)
      const id = Number(html.match(/data-tmdb-id="(\d+)"/)?.[1])
      const type = html.match(/data-tmdb-type="(\w+)"/)?.[1]
      if (!Number.isInteger(id) || id <= 0) return null
      return { kind: type === 'tv' ? 'tv' : 'movie', tmdbId: id }
    },
  }
}

function metaTitle(html: string): string | null {
  const raw = html.match(/<meta property="og:title" content="([^"]*)"/)?.[1]
  return raw ? decodeEntities(raw).trim() || null : null
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#0*39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}
