import type { LibraryTrack } from '@shared/types/library'
import type { MusicAlbumDetails, MusicIdSource, MusicIdType } from '@shared/types/metadata'
import type { MusicFavoriteTrackInput, MusicReleaseKind } from '@shared/types/shelf'
import type { MusicPageState } from '@shared/types/views'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  getFavoriteSongs,
  getLibraryAlbum,
  getMusicArtist,
  getMusicPageState,
  getMusicRecording,
  getMusicSourceItem,
  listLibraryAlbums,
  listLibraryArtists,
  listLibraryTracks,
  listMusicCollections,
  listSavedWorks,
  removeLibraryResource,
  saveLibraryResource,
  setFavoriteSong,
} from '@/lib/api'
import { pollUnlessLive } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

export function useLibraryAlbums() {
  return useQuery({ queryKey: queryKeys.music.drive.albums, queryFn: listLibraryAlbums })
}

export function useLibraryArtists(enabled = true) {
  return useQuery({ queryKey: queryKeys.music.drive.artists, queryFn: listLibraryArtists, enabled })
}

export function useLibraryTracks(enabled = true) {
  return useQuery({ queryKey: queryKeys.music.drive.tracks, queryFn: listLibraryTracks, enabled })
}

/** An album's tracks in the drive (null when it holds none), refreshed while a request brings it. */
export function useLibraryAlbum(albumKey: string | null, poll = false) {
  return useQuery({
    queryKey: queryKeys.music.drive.album(albumKey ?? ''),
    queryFn: () => getLibraryAlbum(albumKey ?? ''),
    enabled: Boolean(albumKey),
    refetchInterval: pollUnlessLive(poll ? 15_000 : false),
  })
}

export function useMusicArtist(artistKey: string | null) {
  return useQuery({
    queryKey: queryKeys.music.artist(artistKey ?? ''),
    queryFn: () => getMusicArtist(artistKey ?? ''),
    enabled: Boolean(artistKey),
    staleTime: 10 * 60_000,
  })
}

/** A MusicBrainz song (`musicbrainz:recording:<mbid>`) with the album it is filed under. */
export function useMusicRecording(mediaKey: string) {
  return useQuery({
    queryKey: queryKeys.music.recording(mediaKey),
    queryFn: () => getMusicRecording(mediaKey),
    staleTime: 10 * 60_000,
  })
}

/** A music service's item by its id there, with the MusicBrainz ids AirMeta matched it to. */
export function useMusicSourceItem(source: MusicIdSource, type: MusicIdType, id: string) {
  return useQuery({
    queryKey: queryKeys.music.sourceItem(source, type, id),
    queryFn: () => getMusicSourceItem(source, type, id),
    retry: false,
  })
}

/** The release group an album or one of its editions belongs to. */
export function albumKeyOf(album: Pick<MusicAlbumDetails, 'releaseGroupMbid'>): string {
  return `musicbrainz:release-group:${album.releaseGroupMbid}`
}

/** Playlists synced from the member's music connectors (Netease), on the collections key a sync refreshes. */
export function useImportedPlaylists() {
  return useQuery({
    queryKey: queryKeys.music.library('playlist'),
    queryFn: async () => (await listMusicCollections()).items,
  })
}

/** The albums the member saved (liked), and liking or unliking one: a Favorite on the album's item. */
export function useSavedAlbums(state?: MusicPageState | null) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const albums = useQuery({
    queryKey: queryKeys.music.library('album'),
    queryFn: () => listSavedWorks('music'),
    enabled: state === undefined,
  })
  const has = (mediaKey: string) =>
    (state === undefined ? albums.data?.map((album) => album.mediaKey) : state?.savedAlbumKeys)?.includes(mediaKey) ??
    false
  const mutation = useMutation({
    mutationFn: async (mediaKey: string) => {
      const saved = has(mediaKey)
      if (saved) await removeLibraryResource({ mediaKey, kind: 'music' })
      else await saveLibraryResource({ mediaKey, kind: 'music', status: 'saved' })
      return saved
    },
    onSuccess: async (wasSaved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.music.library('album') }),
        queryClient.invalidateQueries({ queryKey: ['music', 'drive', 'page'] }),
      ])
      toast.success(wasSaved ? t('musicAlbumUnliked') : t('musicAlbumLiked'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('albumSaveFailed')),
  })
  return {
    albums,
    has,
    pendingKey: mutation.isPending ? mutation.variables : null,
    toggle: (mediaKey: string) => mutation.mutate(mediaKey),
  }
}

/** The member's liked songs, and liking or unliking one. */
export function useFavoriteSongs(favoriteKeys?: string[], enabled = true) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const favorites = useQuery({
    queryKey: queryKeys.music.favorites,
    queryFn: getFavoriteSongs,
    enabled: enabled && favoriteKeys === undefined,
  })
  const mutation = useMutation({
    mutationFn: ({ track, selected }: { track: MusicFavoriteTrackInput; selected: boolean }) =>
      setFavoriteSong(track, selected),
    onSuccess: async (_payload, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['music', 'library'] }),
        queryClient.invalidateQueries({ queryKey: ['music', 'drive', 'page'] }),
      ])
      toast.success(variables.selected ? t('favoriteSongAdded') : t('favoriteSongRemoved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('favoriteSongFailed')),
  })
  const has = (mediaKey: string) =>
    favoriteKeys?.includes(mediaKey) ?? favorites.data?.tracks.some((track) => track.mediaKey === mediaKey) ?? false
  return {
    favorites,
    has,
    pendingMediaKey: mutation.isPending ? mutation.variables?.track.mediaKey : null,
    toggle: (track: MusicFavoriteTrackInput) => mutation.mutate({ track, selected: !has(track.mediaKey) }),
  }
}

/** The key a liked MusicBrainz track is kept under: its recording, else its place on the album. */
export function favoriteKey(releaseGroupMbid: string, disc: number, position: number, recordingKey: string | null) {
  return recordingKey ?? `musicbrainz:recording:${releaseGroupMbid}:${disc}:${position}`
}

/** A MusicBrainz album track as a liked song. */
export function favoriteTrackInput(
  album: Pick<
    MusicAlbumDetails,
    'releaseGroupMbid' | 'title' | 'artist' | 'releaseDate' | 'firstReleaseDate' | 'primaryType' | 'coverArt'
  >,
  track: {
    discNumber: number
    trackNumber: number
    title: string
    recordingKey: string | null
    durationMs: number | null
    isrcs?: string[]
  },
): MusicFavoriteTrackInput {
  const mediaKey = favoriteKey(album.releaseGroupMbid, track.discNumber, track.trackNumber, track.recordingKey)
  const coverUrl = album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl
  return {
    provider: 'musicbrainz',
    externalId: mediaKey.slice('musicbrainz:recording:'.length),
    mediaKey,
    title: track.title,
    artists: album.artist ? [album.artist] : [],
    release: {
      id: `musicbrainz:${album.releaseGroupMbid}`,
      provider: 'musicbrainz',
      externalId: album.releaseGroupMbid,
      title: album.title,
      artists: album.artist ? [album.artist] : [],
      releaseDate: album.releaseDate ?? album.firstReleaseDate,
      releaseType: releaseKind(album.primaryType),
      providerReleaseType: album.primaryType,
      coverUrl,
      discNumber: track.discNumber,
      trackNumber: track.trackNumber,
    },
    coverUrl,
    durationMs: track.durationMs,
    isrcs: track.isrcs ?? [],
  }
}

/** A track of the drive as a liked song, for liking from the mini player or the Songs view. */
export function libraryTrackFavorite(track: LibraryTrack): MusicFavoriteTrackInput {
  const releaseGroupMbid = track.albumKey.split(':').at(-1) ?? ''
  return favoriteTrackInput(
    {
      releaseGroupMbid,
      title: track.albumTitle,
      artist: track.artist,
      releaseDate: null,
      firstReleaseDate: null,
      primaryType: 'Album',
      coverArt: { frontUrl: track.coverUrl, frontThumbnailUrl: track.coverUrl, backUrl: null, backThumbnailUrl: null },
    },
    {
      discNumber: track.discNumber,
      trackNumber: track.trackNumber ?? 0,
      title: track.title,
      recordingKey: track.recordingKey,
      durationMs: track.durationMs,
    },
  )
}

function releaseKind(value: string | null): MusicReleaseKind {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'album' || normalized === 'single' || normalized === 'ep' || normalized === 'broadcast')
    return normalized
  return normalized ? 'other' : 'unknown'
}

export function useMusicPageState(mediaKey: string | null, requestedKey?: string, artistKey?: string) {
  return useQuery({
    queryKey: ['music', 'drive', 'page', mediaKey, requestedKey, artistKey],
    queryFn: () => getMusicPageState(mediaKey ?? '', requestedKey, artistKey),
    enabled: Boolean(mediaKey),
    refetchInterval: (query) => pollUnlessLive(query.state.data?.request?.stage === 'downloading' ? 15_000 : false)(),
  })
}
