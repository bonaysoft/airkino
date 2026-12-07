import {
  LIBRARY_TITLE_ORDER_BY,
  type LibraryResourceInput,
  type LibraryResourceStateInput,
  type LibraryTitleKind,
  type LibraryTitleSort,
  type LibraryTitlesPage,
  type Paged,
  type RecentLibraryTitles,
} from '@shared/types/library'
import type { CalendarEntry, CalendarRange } from '@shared/types/metadata'
import type {
  LibraryMediaItem,
  LibraryMediaPage,
  LibraryPageInput,
  LibraryStateItem,
  MusicCollectionSummary,
  MusicFavoriteTrackInput,
} from '@shared/types/shelf'
import type { MusicAutomaticRequestsResult } from '@shared/types/subscriptions'
import type { MusicCollectionDetails } from '@shared/types/views'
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

export const LIBRARY_STATES_PAGE_SIZE = 500

export function listLibraryStates(page: number) {
  return apiRequest<Paged<LibraryStateItem>>(
    `/api/library/states${query({ page, pageSize: LIBRARY_STATES_PAGE_SIZE })}`,
    'Failed to load library states.',
  )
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
  return apiRequest<void>(
    `/api/library/items/${encodeURIComponent(input.mediaKey)}`,
    'Failed to remove library item.',
    {
      method: 'DELETE',
    },
  )
}

export function listMusicCollections(page: number) {
  return apiRequest<Paged<MusicCollectionSummary>>(
    `/api/library/music/collections${query({ page, pageSize: 50 })}`,
    'Failed to load music collections.',
  )
}

export async function listSavedWorks(kind: 'music' | 'book'): Promise<LibraryMediaItem[]> {
  const saved: LibraryMediaItem[] = []
  for (let page = 1; ; page += 1) {
    const result = await listLibrary({ page, pageSize: 100, kind, status: 'all', orderBy: 'savedAt desc' })
    saved.push(...result.items.filter((item) => item.savedAt !== null))
    if (page >= result.totalPages) return saved
  }
}

export async function getMusicCollection(id: string) {
  return apiRequest<MusicCollectionDetails>(`/api/library/music/collections/${id}`, 'Failed to load music collection.')
}

export async function removeMusicCollection(id: string) {
  return apiRequest<void>(`/api/library/music/collections/${id}`, 'Failed to remove music collection.', {
    method: 'DELETE',
  })
}

export async function enablePlaylistRequests(id: string) {
  return apiRequest<MusicAutomaticRequestsResult>(
    `/api/library/music/collections/${id}/automatic-requests`,
    'Failed to turn on automatic requests.',
    { method: 'PUT', body: JSON.stringify({}) },
  )
}

export async function disablePlaylistRequests(id: string) {
  return apiRequest<void>(
    `/api/library/music/collections/${id}/automatic-requests`,
    'Failed to turn off automatic requests.',
    { method: 'DELETE' },
  )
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

export function getLibraryTitles(input: {
  kind: LibraryTitleKind
  genre?: string
  sort: LibraryTitleSort
  language: string
  page: number
}): Promise<LibraryTitlesPage> {
  return apiRequest<LibraryTitlesPage>(
    `/api/library/titles${query({
      page: input.page,
      pageSize: 40,
      kind: input.kind,
      genre: input.genre,
      orderBy: LIBRARY_TITLE_ORDER_BY[input.sort],
      language: input.language,
    })}`,
    'Failed to load the library.',
  )
}

export function getRecentLibraryTitles(limit: number, language: string): Promise<RecentLibraryTitles> {
  return apiRequest<RecentLibraryTitles>(
    `/api/library/recent-titles${query({ limit, language })}`,
    'Failed to load the library.',
  )
}
