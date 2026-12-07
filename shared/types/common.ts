export type MediaKind = 'movie' | 'tv'
export type LibraryKind = MediaKind | 'music' | 'book'

export const HEALTH_STATUSES = ['unknown', 'online', 'offline'] as const
export type HealthStatus = (typeof HEALTH_STATUSES)[number]

export type ConnectionPatch<T> = Omit<Partial<T>, 'credentials' | 'options' | 'description'> & {
  description?: string | null
  credentials?: Record<string, string | null> | null
  options?: Record<string, string | null> | null
}

export type RequestKind = LibraryKind

export const REQUEST_KINDS: readonly RequestKind[] = ['movie', 'tv', 'music', 'book']

export interface Pagination {
  page: number
  pageSize: number
  totalItems: number
  totalPages: number
}

export interface PageOfItems<T> {
  items: T[]
  pagination: Pagination
}
