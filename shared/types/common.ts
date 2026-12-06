export type MediaKind = 'movie' | 'tv'
export type LibraryKind = MediaKind | 'music' | 'book'

export const HEALTH_STATUSES = ['unknown', 'online', 'offline'] as const
export type HealthStatus = (typeof HEALTH_STATUSES)[number]

export type ConnectionPatch<T> = Omit<Partial<T>, 'credentials' | 'options' | 'description'> & {
  description?: string | null
  credentials?: Record<string, string | null> | null
  options?: Record<string, string | null> | null
}

/** What a user can request: a film, one season of a series, a book or an album. */
export type RequestKind = LibraryKind

/** The kinds a request can be for, in the order they are shown. */
export const REQUEST_KINDS: readonly RequestKind[] = ['movie', 'tv', 'music', 'book']
