// Personal playlists: the built-in Jellyfin server's playlists, so a list made on the web is in
// every Jellyfin client and one made in Infuse is on the web. A person sees and changes their
// own playlists and those without an owner.

import { moveEntry } from '@server/domain/collections'
import { TICKS_PER_SECOND } from '@server/domain/play-state'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type { PlaylistDetails, PlaylistEntry, PlaylistSummary, Playlists, PlaylistTitle } from '@shared/types'
import type { PlaylistEntryRecord, PlaylistRecord } from '../ports'
import type { LibraryDeps } from './deps'
import { imageUrl } from './title-cards'

type StoredPlaylist = PlaylistRecord & { entries: PlaylistEntryRecord[] }

export async function listPlaylists(deps: LibraryDeps, userId: string): Promise<Playlists> {
  const playlists = await deps.playlistsRepo.listVisible(userId)
  return { items: playlists.map(summary) }
}

export async function getPlaylist(deps: LibraryDeps, userId: string, id: string): Promise<PlaylistDetails> {
  return details(await visiblePlaylist(deps, userId, id))
}

export async function createPlaylist(
  deps: LibraryDeps,
  userId: string,
  input: { name: string; titles: PlaylistTitle[] },
): Promise<PlaylistDetails> {
  const itemIds = await titleItems(deps, input.titles)
  const created = await deps.playlistsRepo.create({ ownerUserId: userId, name: input.name, itemIds })
  return getPlaylist(deps, userId, created.id)
}

export async function deletePlaylist(deps: LibraryDeps, userId: string, id: string): Promise<void> {
  await visiblePlaylist(deps, userId, id)
  await deps.playlistsRepo.delete(id)
}

/** Adds titles at the end: a film, a series' episodes in order, or one episode. */
export async function addPlaylistTitles(
  deps: LibraryDeps,
  userId: string,
  id: string,
  titles: PlaylistTitle[],
): Promise<PlaylistDetails> {
  await visiblePlaylist(deps, userId, id)
  await deps.playlistsRepo.append(id, await titleItems(deps, titles))
  return getPlaylist(deps, userId, id)
}

export async function removePlaylistEntry(
  deps: LibraryDeps,
  userId: string,
  id: string,
  entryId: string,
): Promise<void> {
  await visiblePlaylist(deps, userId, id)
  if (!(await deps.playlistsRepo.removeEntry(id, entryId))) throw new ResourceNotFoundError('Playlist entry not found.')
}

/** Moves one entry to a new place (0 is first); the others keep their order. */
export async function movePlaylistEntry(
  deps: LibraryDeps,
  userId: string,
  id: string,
  entryId: string,
  index: number,
): Promise<PlaylistDetails> {
  const playlist = await visiblePlaylist(deps, userId, id)
  const order = playlist.entries.map((entry) => entry.entryId)
  const from = order.indexOf(entryId)
  if (from < 0) throw new ResourceNotFoundError('Playlist entry not found.')
  await deps.playlistsRepo.reorder(id, moveEntry(order, from, index))
  return getPlaylist(deps, userId, id)
}

async function visiblePlaylist(deps: LibraryDeps, userId: string, id: string): Promise<StoredPlaylist> {
  const playlist = await deps.playlistsRepo.get(id)
  // Someone else's playlist is not shown to anyone but them, so it reads as missing.
  if (!playlist || (playlist.ownerUserId !== null && playlist.ownerUserId !== userId)) {
    throw new ResourceNotFoundError('Playlist not found.')
  }
  return playlist
}

async function titleItems(deps: LibraryDeps, titles: PlaylistTitle[]): Promise<string[]> {
  const itemIds: string[] = []
  for (const title of titles) {
    const found = await deps.playlistsRepo.findTitleItems(title)
    // Only what the library holds can be played from a playlist.
    if (found.length === 0) throw new ResourceConflictError('The library does not hold this title.')
    itemIds.push(...found)
  }
  return itemIds
}

function summary(playlist: StoredPlaylist): PlaylistSummary {
  const audio = playlist.entries.filter((entry) => AUDIO_TYPES.has(entry.item.type)).length
  return {
    id: playlist.id,
    name: playlist.name,
    videoCount: playlist.entries.length - audio,
    audioCount: audio,
    covers: playlist.entries.slice(0, 4).flatMap((entry) => {
      const url = imageUrl(entry.item.backdropPath ?? entry.item.posterPath, 'w780')
      return url ? [url] : []
    }),
    createdAt: new Date(playlist.createdAt).toISOString(),
    updatedAt: new Date(playlist.updatedAt).toISOString(),
  }
}

function details(playlist: StoredPlaylist): PlaylistDetails {
  const entries = playlist.entries.map(entry)
  const runtimes = entries.flatMap((item) => (item.runtimeSeconds === null ? [] : [item.runtimeSeconds]))
  return {
    ...summary(playlist),
    entries,
    runtimeSeconds: runtimes.length > 0 ? runtimes.reduce((total, seconds) => total + seconds, 0) : null,
  }
}

const AUDIO_TYPES = new Set(['Audio', 'MusicAlbum', 'MusicVideo', 'AudioBook'])

function entry({ entryId, item }: PlaylistEntryRecord): PlaylistEntry {
  const kind = item.type === 'Movie' ? 'movie' : item.type === 'Episode' ? 'episode' : 'other'
  return {
    entryId,
    kind,
    tmdbId: item.tmdbId,
    seasonNumber: kind === 'episode' ? item.seasonNumber : null,
    episodeNumber: kind === 'episode' ? item.episodeNumber : null,
    title: item.title,
    episodeTitle: item.episodeTitle,
    releaseYear: item.year ? String(item.year) : null,
    overview: item.overview,
    rating: item.rating ? Math.round(item.rating * 10) / 10 : null,
    posterUrl: imageUrl(item.posterPath, 'w185'),
    backdropUrl: imageUrl(item.backdropPath, 'w780'),
    runtimeSeconds: item.runtimeTicks ? Math.round(item.runtimeTicks / TICKS_PER_SECOND) : null,
  }
}
