import type { ArtistProfileProvider, ArtistProfileSources, MusicArtistLookup } from '@server/usecases/ports'
import type { MusicArtistDetails } from '@shared/types'

// The profile is an extra on the artist page; a slow source is skipped rather than waited on.
const TIMEOUT_MS = 4000
// Deezer's own artist matches, of which the best known is the photo.
const MAX_DEEZER_CANDIDATES = 3

interface DeezerArtist {
  id?: number
  name?: string
  nb_fan?: number
  picture_xl?: string
}

interface WikidataEntity {
  entities?: Record<string, { sitelinks?: { enwiki?: { title?: string } } }>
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

const sameName = (a: string | undefined, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase()

/** Deezer's placeholder for an artist without a photo has an empty image hash: `/images/artist//`. */
function realPhoto(url: string | undefined): string | null {
  return url && !url.includes('/images/artist//') ? url : null
}

/**
 * The artist's Deezer photo: among the Deezer artists MusicBrainz links, or else Deezer's search
 * results, the one with the artist's exact name and the most fans.
 */
async function deezerPhoto(base: string, artist: Pick<MusicArtistLookup, 'name' | 'deezerIds'>) {
  const candidates = artist.deezerIds.length
    ? await Promise.all(
        artist.deezerIds.slice(0, MAX_DEEZER_CANDIDATES).map((id) => readJson<DeezerArtist>(`${base}/artist/${id}`)),
      )
    : ((await readJson<{ data?: DeezerArtist[] }>(`${base}/search/artist?q=${encodeURIComponent(artist.name)}&limit=5`))
        ?.data ?? [])
  const best = candidates
    .filter((candidate): candidate is DeezerArtist => sameName(candidate?.name, artist.name))
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0]
  return realPhoto(best?.picture_xl)
}

/** The English Wikipedia summary of the article Wikidata links the artist to. */
async function wikipediaBiography(
  sources: ArtistProfileSources,
  wikidataId: string | null,
): Promise<MusicArtistDetails['biography']> {
  if (!sources.wikidata || !sources.wikipedia || !wikidataId) return null
  const entity = await readJson<WikidataEntity>(`${sources.wikidata}/wiki/Special:EntityData/${wikidataId}.json`)
  const title = entity?.entities?.[wikidataId]?.sitelinks?.enwiki?.title
  if (!title) return null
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
    const [photoUrl, biography] = await Promise.all([
      sources.deezer ? deezerPhoto(sources.deezer, artist) : null,
      wikipediaBiography(sources, artist.wikidataId),
    ])
    return { photoUrl, biography }
  },
}
