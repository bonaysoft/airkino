import type { BookSearchItem, MediaSearchItem, MusicAlbumSearchItem, PersonSearchItem } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { searchBooks, searchMedia, searchMusicAlbums, searchPeople } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** How many results the palette asks each catalog for. */
export const GLOBAL_SEARCH_PAGE_SIZE = 20

export interface GlobalSearchGroup<T> {
  items: T[]
  pending: boolean
  failed: boolean
}

export interface GlobalSearchResults {
  media: GlobalSearchGroup<MediaSearchItem>
  people: GlobalSearchGroup<PersonSearchItem>
  music: GlobalSearchGroup<MusicAlbumSearchItem>
  books: GlobalSearchGroup<BookSearchItem>
}

/** Searches the film & TV, people, music and book catalogs for one query at once. */
export function useGlobalSearch(query: string, language: string): GlobalSearchResults {
  const enabled = query.length > 0
  const media = useQuery({
    queryKey: queryKeys.media.search(query, language),
    queryFn: async () => (await searchMedia(query, language)).results,
    enabled,
  })
  const people = useQuery({
    queryKey: queryKeys.globalSearch('people', query, language),
    queryFn: () => searchPeople(query, language),
    enabled,
  })
  const music = useQuery({
    queryKey: queryKeys.globalSearch('music', query),
    queryFn: async () => (await searchMusicAlbums({ query, page: 1, pageSize: GLOBAL_SEARCH_PAGE_SIZE })).results,
    enabled,
  })
  const books = useQuery({
    queryKey: queryKeys.globalSearch('books', query),
    queryFn: async () => (await searchBooks({ query, page: 1, pageSize: GLOBAL_SEARCH_PAGE_SIZE })).results,
    enabled,
  })
  return {
    media: { items: media.data ?? [], pending: enabled && media.isPending, failed: media.isError },
    people: { items: people.data ?? [], pending: enabled && people.isPending, failed: people.isError },
    music: { items: music.data ?? [], pending: enabled && music.isPending, failed: music.isError },
    books: { items: books.data ?? [], pending: enabled && books.isPending, failed: books.isError },
  }
}
