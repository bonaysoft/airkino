import type { PageOf, PageWindow } from '@server/kernel/domain/page-window'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { imageUrl } from '@server/modules/library'
import type { PlaylistDetails, PlaylistEntry, PlaylistSummary, PlaylistTitle } from '@shared/types/shelf'
import { AUDIO_ITEM_TYPES, moveEntry } from '../domain/collections'
import { TICKS_PER_SECOND } from '../domain/play-state'
import type { PlaylistEntryRecord, PlaylistFilter, PlaylistRecord } from '../ports'
import type { ShelfDeps } from './deps'

type StoredPlaylist = PlaylistRecord & { entries: PlaylistEntryRecord[] }

export async function listPlaylists(
  deps: ShelfDeps,
  userId: string,
  filter: PlaylistFilter,
  window: PageWindow,
): Promise<PageOf<PlaylistSummary>> {
  const playlists = await deps.playlistsRepo.listVisible(userId, filter, window)
  return { items: playlists.items.map(summary), total: playlists.total }
}

export async function getPlaylist(deps: ShelfDeps, userId: string, id: string): Promise<PlaylistDetails> {
  return details(await visiblePlaylist(deps, userId, id))
}

export async function createPlaylist(
  deps: ShelfDeps,
  userId: string,
  input: { name: string; titles: PlaylistTitle[] },
): Promise<PlaylistDetails> {
  const itemIds = await titleItems(deps, input.titles)
  const created = await deps.playlistsRepo.create({ ownerUserId: userId, name: input.name, itemIds })
  return getPlaylist(deps, userId, created.id)
}

export async function deletePlaylist(deps: ShelfDeps, userId: string, id: string): Promise<void> {
  await visiblePlaylist(deps, userId, id)
  await deps.playlistsRepo.delete(id)
}

export async function addPlaylistTitles(
  deps: ShelfDeps,
  userId: string,
  id: string,
  titles: PlaylistTitle[],
): Promise<{ playlist: PlaylistDetails; added: PlaylistEntry[] }> {
  const before = new Set((await visiblePlaylist(deps, userId, id)).entries.map((entry) => entry.entryId))
  await deps.playlistsRepo.append(id, await titleItems(deps, titles))
  const playlist = await getPlaylist(deps, userId, id)
  return { playlist, added: playlist.entries.filter((entry) => !before.has(entry.entryId)) }
}

export async function getPlaylistEntry(
  deps: ShelfDeps,
  userId: string,
  id: string,
  entryId: string,
): Promise<PlaylistEntry> {
  const entry = (await getPlaylist(deps, userId, id)).entries.find((item) => item.entryId === entryId)
  if (!entry) throw new ResourceNotFoundError('Playlist entry not found.')
  return entry
}

export async function removePlaylistEntry(deps: ShelfDeps, userId: string, id: string, entryId: string): Promise<void> {
  await visiblePlaylist(deps, userId, id)
  if (!(await deps.playlistsRepo.removeEntry(id, entryId))) throw new ResourceNotFoundError('Playlist entry not found.')
}

export async function movePlaylistEntry(
  deps: ShelfDeps,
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

async function visiblePlaylist(deps: ShelfDeps, userId: string, id: string): Promise<StoredPlaylist> {
  const playlist = await deps.playlistsRepo.get(id)
  if (!playlist || (playlist.ownerUserId !== null && playlist.ownerUserId !== userId)) {
    throw new ResourceNotFoundError('Playlist not found.')
  }
  return playlist
}

async function titleItems(deps: ShelfDeps, titles: PlaylistTitle[]): Promise<string[]> {
  const itemIds: string[] = []
  for (const title of titles) {
    const found = await deps.playlistsRepo.findTitleItems(title)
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

const AUDIO_TYPES: ReadonlySet<string> = new Set(AUDIO_ITEM_TYPES)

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
