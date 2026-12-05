import type {
  CalendarEntry,
  CalendarRange,
  LibraryMediaPage,
  LibraryPageInput,
  LibraryResourceInput,
  LibraryResourceStateInput,
  LibraryStateItem,
  LibraryTitleKind,
  LibraryTitleSort,
  LibraryTitles,
  MusicCollectionDetails,
  MusicCollectionSummary,
  MusicFavoriteTrackInput,
  MusicSubscriptionMutationResult,
  RecentLibraryTitles,
} from '@shared/types'
import { ApiError, type ApiPage, apiRequest, query } from './client'

export async function listLibrary(input: LibraryPageInput): Promise<LibraryMediaPage> {
  const response = await apiRequest<
    ApiPage<LibraryMediaPage['items'][number]> & { pagination: { totalItems: number; totalPages: number } }
  >(
    `/api/library/items${query({
      page: input.page,
      pageSize: input.pageSize,
      language: input.language,
      kind: input.kind && input.kind !== 'all' ? input.kind : undefined,
      status: input.status && input.status !== 'all' ? input.status : undefined,
      onlyInLibrary: input.onlyInLibrary ? 'true' : undefined,
      orderBy: input.orderBy,
    })}`,
    'Failed to load library.',
  )
  return {
    items: response.items,
    page: response.pagination.page,
    pageSize: response.pagination.pageSize,
    totalResults: response.pagination.totalItems,
    totalPages: response.pagination.totalPages,
  }
}

export async function listCalendarEntries(input: CalendarRange & { language: string }) {
  const response = await apiRequest<{ items: CalendarEntry[] }>(
    `/api/library/calendar-entries${query({ from: input.from, to: input.to, language: input.language })}`,
    'Failed to load the calendar.',
  )
  return response.items
}

export async function listLibraryStates() {
  return apiRequest<{ items: LibraryStateItem[] }>('/api/library/states', 'Failed to load library states.')
}

export async function saveLibraryResource(input: LibraryResourceStateInput & { language?: string }) {
  return apiRequest<LibraryStateItem>(
    `/api/library/items/${encodeURIComponent(input.mediaKey)}`,
    'Failed to save library item.',
    {
      method: 'PUT',
      body: JSON.stringify({ status: input.status, language: input.language, readingPreview: input.readingPreview }),
    },
  )
}

export async function removeLibraryResource(input: LibraryResourceInput) {
  return apiRequest<{ mediaKey: string; kind: LibraryResourceInput['kind'] }>(
    `/api/library/items/${encodeURIComponent(input.mediaKey)}`,
    'Failed to remove library item.',
    {
      method: 'DELETE',
    },
  )
}

export async function listMusicCollections(kind: 'playlist' | 'album') {
  return apiRequest<{ items: MusicCollectionSummary[] }>(
    `/api/library/music/collections?kind=${kind}`,
    'Failed to load music collections.',
  )
}

export async function getMusicCollection(id: string) {
  return apiRequest<MusicCollectionDetails>(`/api/library/music/collections/${id}`, 'Failed to load music collection.')
}

export async function removeMusicCollection(id: string) {
  return apiRequest<{ id: string }>(`/api/library/music/collections/${id}`, 'Failed to remove music collection.', {
    method: 'DELETE',
  })
}

export async function enableMusicCollectionSubscription(id: string) {
  return apiRequest<MusicSubscriptionMutationResult>(
    `/api/library/music/collections/${id}/subscription`,
    'Failed to turn on automatic requests.',
    { method: 'PUT', body: JSON.stringify({}) },
  )
}

export async function disableMusicCollectionSubscription(id: string) {
  return apiRequest<MusicSubscriptionMutationResult>(
    `/api/library/music/collections/${id}/subscription`,
    'Failed to turn off automatic requests.',
    { method: 'DELETE' },
  )
}

export async function saveMusicAlbum(mediaKey: string) {
  return apiRequest<MusicCollectionDetails>('/api/library/music/albums', 'Failed to save music album.', {
    method: 'POST',
    body: JSON.stringify({ mediaKey }),
  })
}

export async function getFavoriteSongs() {
  try {
    return await apiRequest<MusicCollectionDetails>('/api/library/music/favorites', 'Failed to load favorite songs.')
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export async function setFavoriteSong(track: MusicFavoriteTrackInput, selected: boolean) {
  return apiRequest<void>(
    `/api/library/music/favorites/tracks/${encodeURIComponent(track.mediaKey)}`,
    'Failed to update favorite song.',
    selected ? { method: 'PUT', body: JSON.stringify({ track }) } : { method: 'DELETE' },
  )
}

/** Every film and series the drive holds, filtered and ordered (the Films & Series Library tab). */
export function getLibraryTitles(input: {
  kind: LibraryTitleKind
  genre?: string
  sort: LibraryTitleSort
  language: string
}): Promise<LibraryTitles> {
  return apiRequest<LibraryTitles>(
    `/api/library/titles${query({ kind: input.kind, genre: input.genre, sort: input.sort, language: input.language })}`,
    'Failed to load the library.',
  )
}

/** The drive's newest additions, with the episodes a series gained (Home's Recently added). */
export function getRecentLibraryTitles(limit: number, language: string): Promise<RecentLibraryTitles> {
  return apiRequest<RecentLibraryTitles>(
    `/api/library/recent-titles${query({ limit, language })}`,
    'Failed to load the library.',
  )
}
