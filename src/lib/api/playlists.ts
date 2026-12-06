import type { PlaylistDetails, Playlists, PlaylistTitle } from '@shared/types/shelf'
import { apiRequest, mergePatch } from './client'

export function listPlaylists(): Promise<Playlists> {
  return apiRequest('/api/playlists', 'Failed to load the playlists.')
}

export function getPlaylist(id: string): Promise<PlaylistDetails> {
  return apiRequest(`/api/playlists/${encodeURIComponent(id)}`, 'Failed to load the playlist.')
}

export function createPlaylist(input: { name: string; titles?: PlaylistTitle[] }): Promise<PlaylistDetails> {
  return apiRequest('/api/playlists', 'Failed to create the playlist.', {
    method: 'POST',
    body: JSON.stringify({ name: input.name, titles: input.titles ?? [] }),
  })
}

export function deletePlaylist(id: string): Promise<void> {
  return apiRequest(`/api/playlists/${encodeURIComponent(id)}`, 'Failed to delete the playlist.', { method: 'DELETE' })
}

export function addPlaylistTitles(id: string, titles: PlaylistTitle[]): Promise<PlaylistDetails> {
  return apiRequest(`/api/playlists/${encodeURIComponent(id)}/entries`, 'Failed to add to the playlist.', {
    method: 'POST',
    body: JSON.stringify({ titles }),
  })
}

export function movePlaylistEntry(id: string, entryId: string, position: number): Promise<PlaylistDetails> {
  return apiRequest(
    `/api/playlists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`,
    'Failed to move the entry.',
    mergePatch({ position }),
  )
}

export function removePlaylistEntry(id: string, entryId: string): Promise<void> {
  return apiRequest(
    `/api/playlists/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}`,
    'Failed to remove the entry.',
    { method: 'DELETE' },
  )
}
