import type {
  BookSearchItem,
  MediaSearchItem,
  MusicAlbumSearchItem,
  MusicArtistSearchItem,
  MusicSongSearchItem,
  NovelSearchItem,
  PersonSearchItem,
} from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import {
  searchBooks,
  searchMedia,
  searchMusicAlbums,
  searchMusicArtists,
  searchMusicSongs,
  searchNovels,
  searchPeople,
} from '@/lib/api'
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
  artists: GlobalSearchGroup<MusicArtistSearchItem>
  songs: GlobalSearchGroup<MusicSongSearchItem>
  books: GlobalSearchGroup<BookSearchItem>
  novels: GlobalSearchGroup<NovelSearchItem>
}

/** Searches the film & TV, people, music (albums, artists, songs), book and novel catalogs for one query at once. */
export function useGlobalSearch(query: string, language: string, novelsEnabled: boolean): GlobalSearchResults {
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
  const artists = useQuery({
    queryKey: queryKeys.globalSearch('artists', query),
    queryFn: () => searchMusicArtists(query),
    enabled,
  })
  const songs = useQuery({
    queryKey: queryKeys.globalSearch('songs', query),
    queryFn: () => searchMusicSongs(query),
    enabled,
  })
  const books = useQuery({
    queryKey: queryKeys.globalSearch('books', query),
    queryFn: async () => (await searchBooks({ query, page: 1, pageSize: GLOBAL_SEARCH_PAGE_SIZE })).results,
    enabled,
  })
  const novels = useQuery({
    queryKey: queryKeys.globalSearch('novels', query, language),
    queryFn: () => searchNovels(query, language),
    enabled: enabled && novelsEnabled,
  })
  return {
    media: { items: media.data ?? [], pending: enabled && media.isPending, failed: media.isError },
    people: { items: people.data ?? [], pending: enabled && people.isPending, failed: people.isError },
    music: { items: music.data ?? [], pending: enabled && music.isPending, failed: music.isError },
    artists: { items: artists.data ?? [], pending: enabled && artists.isPending, failed: artists.isError },
    songs: { items: songs.data ?? [], pending: enabled && songs.isPending, failed: songs.isError },
    books: { items: books.data ?? [], pending: enabled && books.isPending, failed: books.isError },
    novels: {
      items: novelsEnabled ? (novels.data ?? []) : [],
      pending: enabled && novelsEnabled && novels.isPending,
      failed: novelsEnabled && novels.isError,
    },
  }
}
