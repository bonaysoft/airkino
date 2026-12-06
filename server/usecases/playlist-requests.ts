// A synced playlist is an import (ADR 0022): its automatic-requests setting requests each of its
// songs that is matched to MusicBrainz as the member, under their approval and quota, the way an
// import list's policy requests its titles. A song that is not matched is never requested.

import type { MusicAutomaticRequests, MusicAutomaticRequestsResult } from '@shared/types'
import type { Deps } from './deps'
import type { ConnectorPlaylistRecord, RequestDisplay, RequestRecord } from './ports'
import { createRequest, RequestAlreadyOpenError, RequestItemInvalidError, RequestQuotaExceededError } from './requests'
import { requestsByKey } from './song-lists'

/**
 * How many songs one check of a playlist requests. Each request looks its song up on MusicBrainz,
 * one a second, so a long playlist is requested over several checks (every sync and matching run).
 */
export const SONGS_REQUESTED_PER_CHECK = 50

export class PlaylistRequestsError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409,
  ) {
    super(message)
    this.name = 'PlaylistRequestsError'
  }
}

/** The synced playlist a member's list is, when it is theirs. */
async function playlistOf(deps: Deps, userId: string, listId: string): Promise<ConnectorPlaylistRecord | null> {
  const playlist = await deps.connectorPlaylistsRepo.findByList(listId)
  return playlist?.userId === userId ? playlist : null
}

export async function enablePlaylistRequests(
  deps: Deps,
  userId: string,
  listId: string,
): Promise<MusicAutomaticRequestsResult> {
  const playlist = await playlistOf(deps, userId, listId)
  if (!playlist) {
    if (await deps.songListsRepo.get(userId, listId)) {
      throw new PlaylistRequestsError('Automatic requests are only available for synced playlists.', 400)
    }
    throw new PlaylistRequestsError('Music collection was not found.', 404)
  }
  const enabled = await deps.connectorPlaylistsRepo.setRequestingSongs(playlist.id, true, Date.now())
  if (!enabled) throw new PlaylistRequestsError('Music collection was not found.', 404)
  const result = await requestMatchedSongs(deps, enabled)
  return { automaticRequests: { enabled: true, checkedAt: result.checkedAt }, ...result.counts }
}

export async function disablePlaylistRequests(
  deps: Deps,
  userId: string,
  listId: string,
): Promise<MusicAutomaticRequestsResult> {
  const playlist = await playlistOf(deps, userId, listId)
  const disabled = playlist && (await deps.connectorPlaylistsRepo.setRequestingSongs(playlist.id, false, Date.now()))
  if (!disabled) throw new PlaylistRequestsError('Music collection was not found.', 404)
  // Songs already requested stay requested, as titles an import list requested do.
  return { automaticRequests: toAutomaticRequests(disabled), requested: 0, unmatched: 0 }
}

/** Requests the songs a playlist with automatic requests gained or that were matched since. */
export async function checkPlaylistRequests(deps: Deps, playlist: ConnectorPlaylistRecord): Promise<void> {
  if (!playlist.isRequestingSongs || !playlist.listId) return
  await requestMatchedSongs(deps, playlist)
}

async function requestMatchedSongs(
  deps: Deps,
  playlist: ConnectorPlaylistRecord,
): Promise<{ counts: { requested: number; unmatched: number }; checkedAt: string }> {
  if (!playlist.listId) throw new PlaylistRequestsError('Music collection was not found.', 404)
  const entries = await deps.songListsRepo.entries(playlist.listId)
  // Each song is shown as the playlist has it, so requesting it does not ask MusicBrainz again.
  const songs = new Map<string, RequestDisplay>()
  for (const { song } of entries) {
    const key = song.musicbrainz.status === 'matched' ? song.musicbrainz.recordingKey : null
    if (!key || songs.has(key)) continue
    const by = song.artists.join(', ')
    songs.set(key, { title: by ? `${song.title} · ${by}` : song.title, year: null, imageUrl: song.coverUrl })
  }
  const recordingKeys = [...songs.keys()]
  const unmatched = entries.filter(({ song }) => song.musicbrainz.status !== 'matched').length
  const asked = await requestsByKey(deps, playlist.userId, recordingKeys)
  const actor = {
    userId: playlist.userId,
    isAdmin: (await deps.membersRepo.get(playlist.userId))?.role === 'admin',
  }
  const now = Date.now()
  let requested = 0
  for (const mediaKey of recordingKeys) {
    if (requested >= SONGS_REQUESTED_PER_CHECK) break
    if (asked.has(mediaKey)) continue
    let request: RequestRecord
    try {
      request = await createRequest(deps, actor, { mediaKey }, undefined, songs.get(mediaKey))
    } catch (error) {
      if (error instanceof RequestQuotaExceededError) break
      if (error instanceof RequestAlreadyOpenError || error instanceof RequestItemInvalidError) continue
      throw error
    }
    requested += 1
    // Approved songs are searched by the next scheduled run, a batch at a time.
    if (request.status === 'approved') {
      await deps.requestsRepo.setFulfilment(
        request.id,
        { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: null, nextSearchAt: now },
        now,
      )
    }
  }
  await deps.connectorPlaylistsRepo.markRequestsChecked(playlist.id, now)
  return { counts: { requested, unmatched }, checkedAt: new Date(now).toISOString() }
}

function toAutomaticRequests(playlist: ConnectorPlaylistRecord): MusicAutomaticRequests {
  return {
    enabled: playlist.isRequestingSongs,
    checkedAt: playlist.requestsCheckedAt === null ? null : new Date(playlist.requestsCheckedAt).toISOString(),
  }
}
