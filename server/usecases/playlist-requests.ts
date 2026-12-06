// A synced playlist is a subscription (ADR 0022, ADR 0024): turning automatic requests on makes it
// request each of its songs that is matched to MusicBrainz as the member, under their approval
// and quota, the way a list's `request` policy requests its titles. A song that is not matched is
// never requested; it is requested at the check after it is matched.

import type { SubscriptionRecord } from '@server/modules/subscriptions'
import type { MusicAutomaticRequestsResult } from '@shared/types'
import type { Deps } from './deps'
import { checkSubscription } from './subscription-check'

export { SONGS_REQUESTED_PER_CHECK } from './subscription-sources'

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
async function playlistOf(deps: Deps, userId: string, listId: string): Promise<SubscriptionRecord | null> {
  const playlist = await deps.subscriptionsRepo.findByList(listId)
  return playlist?.userId === userId && playlist.source === 'playlist' ? playlist : null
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
  const now = Date.now()
  const enabled = await deps.subscriptionsRepo.update(playlist.id, { action: 'request' }, now)
  if (!enabled) throw new PlaylistRequestsError('Music collection was not found.', 404)
  const outcome = await checkSubscription(deps, null, enabled, now)
  return {
    automaticRequests: { enabled: true, checkedAt: new Date(now).toISOString() },
    requested: outcome?.requested ?? 0,
    unmatched: outcome?.unmatched ?? 0,
  }
}

export async function disablePlaylistRequests(
  deps: Deps,
  userId: string,
  listId: string,
): Promise<MusicAutomaticRequestsResult> {
  const playlist = await playlistOf(deps, userId, listId)
  const disabled = playlist && (await deps.subscriptionsRepo.update(playlist.id, { action: 'mark' }, Date.now()))
  if (!disabled) throw new PlaylistRequestsError('Music collection was not found.', 404)
  // Songs already requested stay requested, as titles a list requested do.
  return { automaticRequests: { enabled: false, checkedAt: null }, requested: 0, unmatched: 0 }
}

/**
 * Each playlist with automatic requests requests its songs matched since, and those a previous
 * check left for later: one check requests a batch, so a long playlist is requested run by run.
 */
export async function checkRequestingPlaylists(deps: Deps): Promise<void> {
  for (const playlist of await deps.subscriptionsRepo.listLive('playlist', 1000)) {
    if (playlist.action !== 'request') continue
    try {
      await checkSubscription(deps, null, playlist)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'music.playlist.requests.failed',
          subscriptionId: playlist.id,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
}
