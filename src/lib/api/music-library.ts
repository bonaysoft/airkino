import type {
  LibraryAlbum,
  LibraryAlbumDetails,
  LibraryArtist,
  LibraryTrack,
  MusicAlbumSearchItem,
  MusicArtistDetails,
} from '@shared/types'
import { ApiError, apiRequest } from './client'

/** Music → Library: the albums the drive holds, newest first. */
export async function listLibraryAlbums(): Promise<LibraryAlbum[]> {
  return (await apiRequest<{ items: LibraryAlbum[] }>('/api/music-library/albums', 'Failed to load the music library.'))
    .items
}

export async function listLibraryArtists(): Promise<LibraryArtist[]> {
  return (await apiRequest<{ items: LibraryArtist[] }>('/api/music-library/artists', 'Failed to load the artists.'))
    .items
}

export async function listLibraryTracks(): Promise<LibraryTrack[]> {
  return (await apiRequest<{ items: LibraryTrack[] }>('/api/music-library/tracks', 'Failed to load the songs.')).items
}

/** An album's tracks in the drive; null when the drive holds none of it. */
export async function getLibraryAlbum(albumKey: string): Promise<LibraryAlbumDetails | null> {
  try {
    return await apiRequest<LibraryAlbumDetails>(
      `/api/music-library/albums/${encodeURIComponent(albumKey)}`,
      'Failed to load the album.',
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

/** A MusicBrainz artist with their albums. */
export async function getMusicArtist(artistKey: string): Promise<MusicArtistDetails> {
  return apiRequest<MusicArtistDetails & { albums: MusicAlbumSearchItem[] }>(
    `/api/catalog/artists/${encodeURIComponent(artistKey)}`,
    'Failed to load the artist.',
  )
}
