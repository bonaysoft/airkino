import type { ArtistProfileProvider, ArtistProfileSources } from '@server/usecases/ports'
import type { MusicArtistDetails } from '@shared/types'

// The profile is an extra on the artist page; a slow source is skipped rather than waited on.
const TIMEOUT_MS = 4000

interface WikidataEntity {
  entities?: Record<
    string,
    {
      sitelinks?: { enwiki?: { title?: string } }
      claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>>
    }
  >
}

interface WikipediaSummary {
  type?: string
  extract?: string
  content_urls?: { desktop?: { page?: string } }
}

async function readJson<T>(url: string): Promise<T | null> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    return (await response.json()) as T
  } catch {
    return null
  }
}

/** The English Wikipedia summary of the article Wikidata links the artist to. */
async function wikipediaBiography(
  sources: ArtistProfileSources,
  wikidataId: string | null,
): Promise<MusicArtistDetails['biography']> {
  if (!sources.wikidata || !sources.wikipedia || !wikidataId) return null
  const entity = await readJson<WikidataEntity>(`${sources.wikidata}/wiki/Special:EntityData/${wikidataId}.json`)
  return summaryOf(sources, entity?.entities?.[wikidataId]?.sitelinks?.enwiki?.title)
}

async function summaryOf(
  sources: ArtistProfileSources,
  title: string | undefined,
): Promise<MusicArtistDetails['biography']> {
  if (!title || !sources.wikipedia) return null
  const summary = await readJson<WikipediaSummary>(
    `${sources.wikipedia}/page/summary/${encodeURIComponent(title.replaceAll(' ', '_'))}`,
  )
  const text = summary?.type === 'standard' ? summary.extract?.trim() : undefined
  if (!text) return null
  return {
    summary: text,
    url: summary?.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
  }
}

export const artistProfileProvider: ArtistProfileProvider = {
  async profile(sources, artist) {
    return { biography: await wikipediaBiography(sources, artist.wikidataId) }
  },
  async person(sources, wikidataId) {
    if (!sources.wikidata) return { biography: null, doubanIds: [] }
    const entity = (await readJson<WikidataEntity>(`${sources.wikidata}/wiki/Special:EntityData/${wikidataId}.json`))
      ?.entities?.[wikidataId]
    // P6441, Douban author ID: Wikidata keeps both the book-author id and the person id there.
    const doubanIds = (entity?.claims?.P6441 ?? [])
      .map((claim) => claim.mainsnak?.datavalue?.value)
      .filter((value): value is string => typeof value === 'string' && /^\d+$/.test(value))
    return { biography: await summaryOf(sources, entity?.sitelinks?.enwiki?.title), doubanIds }
  },
}
