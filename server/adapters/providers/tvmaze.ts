import { throwIfMetadataBusy } from '@server/adapters/gateways/metadata-cloud'
import { episodeKey } from '@server/domain/calendar'
import type { AirTimeProvider } from '@server/usecases/ports'

// Air times are an extra on the calendar; a slow TVmaze is skipped rather than waited on.
const TIMEOUT_MS = 4000

interface TvmazeEpisode {
  season?: number
  number?: number | null
  airstamp?: string | null
}

/** The answer, or null when TVmaze did not answer in time; throws when AirMeta says it is busy. */
async function get(url: string, init?: RequestInit): Promise<Response | null> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null)
  if (response) await throwIfMetadataBusy(response)
  return response
}

/**
 * TVmaze's id for the series: its lookup answers with a redirect to the show, whose URL ends in
 * the id. TheTVDB is tried first, as TVmaze links more shows to it than to IMDb.
 */
async function showId(baseUrl: string, ids: { tvdb: number | null; imdb: string | null }): Promise<string | null> {
  const queries = [ids.tvdb ? `thetvdb=${ids.tvdb}` : null, ids.imdb ? `imdb=${encodeURIComponent(ids.imdb)}` : null]
  for (const query of queries) {
    if (!query) continue
    const response = await get(`${baseUrl}/lookup/shows?${query}`, { redirect: 'manual' })
    await response?.body?.cancel()
    const id = /\/shows\/(\d+)$/.exec(response?.headers.get('location') ?? '')?.[1]
    if (id) return id
  }
  return null
}

export const tvmazeAirTimes: AirTimeProvider = {
  async airTimes(baseUrl, ids) {
    const times = new Map<string, string>()
    const id = await showId(baseUrl, ids)
    if (!id) return times
    const response = await get(`${baseUrl}/shows/${id}/episodes`, { headers: { Accept: 'application/json' } })
    if (!response?.ok) {
      await response?.body?.cancel()
      return times
    }
    const episodes = (await response.json().catch(() => [])) as TvmazeEpisode[]
    for (const episode of Array.isArray(episodes) ? episodes : []) {
      if (episode.season && episode.number && episode.airstamp) {
        times.set(episodeKey(episode.season, episode.number), new Date(episode.airstamp).toISOString())
      }
    }
    return times
  },
}
