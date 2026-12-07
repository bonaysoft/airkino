import type { PlaylistDetails, PlaylistTitle } from '@shared/types/shelf'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PlaylistListFilter } from '@/lib/api'
import {
  addPlaylistTitles,
  createPlaylist,
  deletePlaylist,
  getCollection,
  getPlaylist,
  getTmdbCollection,
  listCollections,
  listPlaylists,
  movePlaylistEntry,
  nextPage,
  pagedItems,
  removePlaylistEntry,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useCollections(enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.collections.root,
    queryFn: ({ pageParam }) => listCollections(pageParam),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    select: pagedItems,
    enabled,
  })
}

export function useCollection(key: { id: string } | { tmdbId: number }, language: string) {
  return useQuery({
    queryKey:
      'id' in key ? queryKeys.collections.detail(key.id, language) : queryKeys.collections.tmdb(key.tmdbId, language),
    queryFn: () => ('id' in key ? getCollection(key.id, language) : getTmdbCollection(key.tmdbId, language)),
    retry: false,
  })
}

export function usePlaylists(filter: PlaylistListFilter = { kind: 'all', orderBy: 'updatedAt desc' }) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.playlists.list, filter.kind, filter.orderBy],
    queryFn: ({ pageParam }) => listPlaylists(pageParam, filter),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    select: pagedItems,
  })
}

export function usePlaylist(id: string) {
  return useQuery({ queryKey: queryKeys.playlists.detail(id), queryFn: () => getPlaylist(id), retry: false })
}

export function useCreatePlaylist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createPlaylist,
    onSuccess: (playlist) => {
      queryClient.setQueryData(queryKeys.playlists.detail(playlist.id), playlist)
      void queryClient.invalidateQueries({ queryKey: queryKeys.playlists.list })
    },
  })
}

export function useAddToPlaylist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; titles: PlaylistTitle[] }) => addPlaylistTitles(input.id, input.titles),
    onSuccess: (playlist) => {
      queryClient.setQueryData(queryKeys.playlists.detail(playlist.id), playlist)
      void queryClient.invalidateQueries({ queryKey: queryKeys.playlists.list })
    },
  })
}

export function useDeletePlaylist() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deletePlaylist,
    onSuccess: (_, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.playlists.detail(id) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.playlists.list })
    },
  })
}

export function useMovePlaylistEntry(id: string) {
  const queryClient = useQueryClient()
  const key = queryKeys.playlists.detail(id)
  return useMutation({
    mutationFn: (input: { entryId: string; position: number }) => movePlaylistEntry(id, input.entryId, input.position),
    onMutate: async ({ entryId, position }) => {
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<PlaylistDetails>(key)
      if (previous) {
        const entries = [...previous.entries]
        const from = entries.findIndex((entry) => entry.entryId === entryId)
        if (from >= 0) {
          const [moved] = entries.splice(from, 1)
          if (moved) entries.splice(position, 0, moved)
          queryClient.setQueryData<PlaylistDetails>(key, { ...previous, entries })
        }
      }
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous)
    },
    onSuccess: (playlist) => queryClient.setQueryData(key, playlist),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.playlists.list }),
  })
}

export function useRemovePlaylistEntry(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (entryId: string) => removePlaylistEntry(id, entryId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.playlists.root }),
  })
}
