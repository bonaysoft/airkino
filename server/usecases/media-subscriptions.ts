// A synced playlist only imports (ADR 0016): with automatic requests on, each of its songs that
// is matched to MusicBrainz is requested as the member, under their approval and quota, the way
// an import list requests its titles. A song that is not matched is never requested.

import type {
  MusicCollectionDetails,
  MusicSubscriptionMutationResult,
  MusicSubscriptionSummary,
  MusicTrackRequest,
} from '@shared/types'
import type { Deps } from './deps'
import type { MediaSubscriptionRecord, RequestDisplay, RequestRecord } from './ports'
import {
  createRequest,
  RequestAlreadyOpenError,
  RequestItemInvalidError,
  RequestNeverGetError,
  RequestQuotaExceededError,
  requestStage,
} from './requests'

/**
 * How many songs one check of a playlist requests. Each request looks its song up on MusicBrainz,
 * one a second, so a long playlist is requested over several checks (every sync and matching run).
 */
export const SONGS_REQUESTED_PER_CHECK = 50

export class MusicSubscriptionError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 404 | 409,
  ) {
    super(message)
    this.name = 'MusicSubscriptionError'
  }
}

/** A playlist with its automatic requests, and each song with the member's request for it. */
export async function getMusicCollectionWithSubscription(
  deps: Deps,
  userId: string,
  collectionId: string,
): Promise<MusicCollectionDetails | null> {
  const details = await deps.musicCollectionsRepo.getDetails(userId, collectionId)
  if (!details) return null
  const subscription = await deps.mediaSubscriptionsRepo.find(userId, 'music_collection', collectionId)
  const requests = await requestsByKey(
    deps,
    userId,
    details.tracks.flatMap((track) => (track.musicbrainz.recordingKey ? [track.musicbrainz.recordingKey] : [])),
  )
  return {
    ...details,
    subscription: subscription ? toSubscriptionSummary(subscription) : null,
    tracks: details.tracks.map((track) => ({
      ...track,
      request: track.musicbrainz.recordingKey ? (requests.get(track.musicbrainz.recordingKey) ?? null) : null,
    })),
  }
}

export async function enableMusicCollectionSubscription(
  deps: Deps,
  userId: string,
  collectionId: string,
): Promise<MusicSubscriptionMutationResult> {
  const collection = await deps.musicCollectionsRepo.get(userId, collectionId)
  if (!collection?.libraryAddedAt) throw new MusicSubscriptionError('Music collection was not found.', 404)
  if (collection.kind !== 'playlist') {
    throw new MusicSubscriptionError('Automatic requests are only available for synced playlists.', 400)
  }
  const subscription = await deps.mediaSubscriptionsRepo.upsertMusicCollection(userId, collectionId, {
    now: new Date().toISOString(),
  })
  const result = await requestMatchedSongs(deps, subscription)
  return { subscription: toSubscriptionSummary(subscription), ...result }
}

export async function disableMusicCollectionSubscription(
  deps: Deps,
  userId: string,
  collectionId: string,
): Promise<MusicSubscriptionMutationResult> {
  const current = await deps.mediaSubscriptionsRepo.find(userId, 'music_collection', collectionId)
  if (!current) throw new MusicSubscriptionError('Music subscription was not found.', 404)
  const subscription = await deps.mediaSubscriptionsRepo.disable(userId, current.id, new Date().toISOString())
  if (!subscription) throw new MusicSubscriptionError('Music subscription was not found.', 404)
  // Songs already requested stay requested, as titles an import list requested do.
  return { subscription: toSubscriptionSummary(subscription), requested: 0, unmatched: 0 }
}

/** Requests the songs a playlist with automatic requests gained or that were matched since. */
export async function evaluateMusicCollectionSubscription(
  deps: Deps,
  userId: string,
  collectionId: string,
): Promise<void> {
  const subscription = await deps.mediaSubscriptionsRepo.find(userId, 'music_collection', collectionId)
  if (!subscription?.enabled) return
  await requestMatchedSongs(deps, subscription)
}

async function requestMatchedSongs(
  deps: Deps,
  subscription: MediaSubscriptionRecord,
): Promise<{ requested: number; unmatched: number }> {
  const collection = await deps.musicCollectionsRepo.getDetails(subscription.userId, subscription.subjectKey)
  if (!collection) throw new MusicSubscriptionError('Music collection was not found.', 404)
  // Each song is shown as the playlist has it, so requesting it does not ask MusicBrainz again.
  const songs = new Map<string, RequestDisplay>()
  for (const track of collection.tracks) {
    const key = track.musicbrainz.status === 'matched' ? track.musicbrainz.recordingKey : null
    if (!key || songs.has(key)) continue
    const by = track.artists.join(', ')
    songs.set(key, { title: by ? `${track.title} · ${by}` : track.title, year: null, imageUrl: track.coverUrl })
  }
  const recordingKeys = [...songs.keys()]
  const unmatched = collection.tracks.filter((track) => track.musicbrainz.status !== 'matched').length
  const asked = await requestsByKey(deps, subscription.userId, recordingKeys)
  const actor = {
    userId: subscription.userId,
    isAdmin: (await deps.membersRepo?.get(subscription.userId))?.role === 'admin',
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
      if (
        error instanceof RequestAlreadyOpenError ||
        error instanceof RequestNeverGetError ||
        error instanceof RequestItemInvalidError
      ) {
        continue
      }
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
  await deps.mediaSubscriptionsRepo.markEvaluated(subscription.id, new Date(now).toISOString())
  return { requested, unmatched }
}

/** The member's live requests for these songs, by recording key. */
async function requestsByKey(
  deps: Deps,
  userId: string,
  recordingKeys: string[],
): Promise<Map<string, MusicTrackRequest>> {
  if (recordingKeys.length === 0) return new Map()
  const found = new Map<string, MusicTrackRequest>()
  for (const request of await deps.requestsRepo.listForRequester(userId, recordingKeys)) {
    // Newest first: the first one seen is the latest.
    if (!found.has(request.mediaKey)) found.set(request.mediaKey, { id: request.id, stage: requestStage(request) })
  }
  return found
}

export function toSubscriptionSummary(subscription: MediaSubscriptionRecord): MusicSubscriptionSummary {
  return {
    id: subscription.id,
    enabled: subscription.enabled,
    lastEvaluatedAt: subscription.lastEvaluatedAt,
    createdAt: subscription.createdAt,
    updatedAt: subscription.updatedAt,
  }
}
