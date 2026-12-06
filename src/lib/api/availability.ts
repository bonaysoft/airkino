import type { SeasonAvailability, TitleAvailability } from '@shared/types/views'
import { apiRequest, query } from './client'

/** At most this many titles go in one availability call; longer lists are split. */
export const AVAILABILITY_BATCH_SIZE = 50

/**
 * Where films and series stand for the signed-in member, keyed by media key such as
 * `tmdb:movie:550` or `tmdb:tv:1399`, in the order asked.
 */
export async function getTitleAvailability(mediaKeys: readonly string[]): Promise<TitleAvailability[]> {
  const unique = [...new Set(mediaKeys)]
  const batches: string[][] = []
  for (let start = 0; start < unique.length; start += AVAILABILITY_BATCH_SIZE) {
    batches.push(unique.slice(start, start + AVAILABILITY_BATCH_SIZE))
  }
  const pages = await Promise.all(
    batches.map((batch) =>
      apiRequest<{ items: TitleAvailability[] }>(
        `/api/availability${query({ mediaKeys: batch.join(',') })}`,
        'Failed to load availability.',
      ),
    ),
  )
  return pages.flatMap((page) => page.items)
}

/** Where each episode of a season stands, and how to play it. */
export function getSeasonAvailability(tmdbId: number, seasonNumber: number): Promise<SeasonAvailability> {
  return apiRequest<SeasonAvailability>(
    `/api/availability/series/${encodeURIComponent(tmdbId)}/seasons/${encodeURIComponent(seasonNumber)}`,
    'Failed to load the season.',
  )
}
