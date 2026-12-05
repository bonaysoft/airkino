import { fetchMetadata, type MetadataDestination } from '@server/adapters/gateways/airmeta-transport'
import type { AnimeEpisodeProvider } from '@server/usecases/ports'

// Placing an episode can wait for the next backfill; a slow ani.zip is not waited on.
const TIMEOUT_MS = 4000

interface AniZipEpisode {
  absoluteEpisodeNumber?: number
  airDate?: string
}

export function createAniZipEpisodes(destination?: MetadataDestination): AnimeEpisodeProvider {
  return {
    async airing(baseUrl, tmdbId, absoluteNumber) {
      const response = await fetchMetadata(destination, `${baseUrl}/mappings?themoviedb_id=${tmdbId}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch(() => null)
      if (!response?.ok) {
        await response?.body?.cancel()
        return null
      }
      const payload = (await response.json().catch(() => null)) as { episodes?: Record<string, AniZipEpisode> } | null
      const episodes = Object.values(payload?.episodes ?? {}).filter(
        (episode): episode is Required<AniZipEpisode> =>
          typeof episode.absoluteEpisodeNumber === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(episode.airDate ?? ''),
      )
      const wanted = episodes.find((episode) => episode.absoluteEpisodeNumber === absoluteNumber)
      if (!wanted) return null
      const sameDayBefore = episodes.filter(
        (episode) => episode.airDate === wanted.airDate && episode.absoluteEpisodeNumber < absoluteNumber,
      ).length
      return { date: wanted.airDate, sameDayBefore }
    },
  }
}

export const aniZipEpisodes = createAniZipEpisodes()
