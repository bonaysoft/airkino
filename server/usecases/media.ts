import type {
  MediaDetails,
  MediaDiscoverInput,
  MediaDiscoverPage,
  MediaGenre,
  MediaKind,
  MediaPersonCredits,
  MediaSearchItem,
  MediaSeasonDetails,
} from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { enrichMediaDetails } from './metadata'
import type { SourceTarget } from './ports'

export async function searchMedia(deps: Deps, query: string, language?: string): Promise<MediaSearchItem[]> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return inDisplayLanguage(source, await deps.mediaProvider.search(source, query))
}

export async function getTrendingMedia(deps: Deps, language?: string): Promise<MediaSearchItem[]> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return inDisplayLanguage(source, await deps.mediaProvider.trending(source))
}

export async function getPopularMedia(deps: Deps, kind: MediaKind, language?: string): Promise<MediaSearchItem[]> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return inDisplayLanguage(source, await deps.mediaProvider.popular(source, kind))
}

export async function discoverMedia(
  deps: Deps,
  input: Omit<MediaDiscoverInput, 'language'> & { language?: string },
): Promise<MediaDiscoverPage> {
  const source = await resolveSourceTarget(deps, 'tmdb', input.language)
  const page = await deps.mediaProvider.discover(source, input)
  return { ...page, results: inDisplayLanguage(source, page.results) }
}

export async function listMediaGenres(deps: Deps, kind: MediaKind, language?: string): Promise<MediaGenre[]> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return deps.mediaProvider.genres(source, kind)
}

export async function getMediaDetails(
  deps: Deps,
  kind: MediaKind,
  id: number,
  watchRegion: string,
  language?: string,
): Promise<MediaDetails> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  const details = await deps.mediaProvider.details(source, kind, id, watchRegion)
  const shown = source.originalLanguage ? await inOriginalLanguage(deps, source, details, watchRegion) : details
  return enrichMediaDetails(deps, shown, source)
}

/**
 * A title read again in its own original language, so its name and overview are the original
 * ones; an English original, or a language TMDB cannot answer in, keeps the first read.
 */
async function inOriginalLanguage(
  deps: Deps,
  source: SourceTarget,
  details: MediaDetails,
  watchRegion: string,
): Promise<MediaDetails> {
  const original = details.language?.toLowerCase()
  if (!original || source.language.toLowerCase().startsWith(original)) return details
  const reread = await deps.mediaProvider
    .details({ ...source, language: original }, details.kind, details.id, watchRegion)
    .catch(() => null)
  return { ...(reread ?? details), title: details.originalTitle }
}

/** List items show their original titles when the display language is each title's own. */
function inDisplayLanguage(source: SourceTarget, items: MediaSearchItem[]): MediaSearchItem[] {
  if (!source.originalLanguage) return items
  return items.map((item) => ({ ...item, title: item.originalTitle || item.title }))
}

export async function getSeasonDetails(
  deps: Deps,
  id: number,
  seasonNumber: number,
  language?: string,
): Promise<MediaSeasonDetails> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return deps.mediaProvider.season(source, id, seasonNumber)
}

export async function getPersonCredits(deps: Deps, id: number, language?: string): Promise<MediaPersonCredits> {
  const source = await resolveSourceTarget(deps, 'tmdb', language)
  return deps.mediaProvider.personCredits(source, id)
}

export async function getWatchClickouts(
  deps: Deps,
  kind: MediaKind,
  id: number,
  watchRegion: string,
): Promise<Record<string, string>> {
  return deps.mediaProvider.watchClickouts(kind, id, watchRegion)
}
