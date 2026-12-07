import { episodeKey } from '../domain/calendar'
import { fetchMetadata, type MetadataDestination } from '../gateways/airmeta-transport'
import { throwIfMetadataBusy } from '../gateways/metadata-cloud'
import type { AirTimeProvider } from '../ports'

const TIMEOUT_MS = 4000

interface TvmazeEpisode {
  season?: number
  number?: number | null
  airstamp?: string | null
}

async function get(url: string, init: RequestInit, metadataOrigin?: MetadataDestination): Promise<Response | null> {
  const response = await fetchMetadata(metadataOrigin, url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(
    () => null,
  )
  if (response) await throwIfMetadataBusy(response, url, metadataOrigin)
  return response
}

async function showId(
  baseUrl: string,
  ids: { tvdb: number | null; imdb: string | null },
  metadataOrigin?: MetadataDestination,
): Promise<string | null> {
  const queries = [ids.tvdb ? `thetvdb=${ids.tvdb}` : null, ids.imdb ? `imdb=${encodeURIComponent(ids.imdb)}` : null]
  for (const query of queries) {
    if (!query) continue
    const response = await get(`${baseUrl}/lookup/shows?${query}`, { redirect: 'manual' }, metadataOrigin)
    await response?.body?.cancel()
    const id = /\/shows\/(\d+)$/.exec(response?.headers.get('location') ?? '')?.[1]
    if (id) return id
  }
  return null
}

export function createTvmazeAirTimes(metadataOrigin?: MetadataDestination): AirTimeProvider {
  return {
    async airTimes(baseUrl, ids) {
      const times = new Map<string, string>()
      const id = await showId(baseUrl, ids, metadataOrigin)
      if (!id) return times
      const response = await get(
        `${baseUrl}/shows/${id}/episodes`,
        { headers: { Accept: 'application/json' } },
        metadataOrigin,
      )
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
}

export const tvmazeAirTimes = createTvmazeAirTimes()
