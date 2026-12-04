import { matchRecording } from '@server/domain/music-match'
import { buildMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { evaluateMusicCollectionSubscription } from './media-subscriptions'
import { MusicProviderError } from './ports'

/** How many songs one run looks up; MusicBrainz answers about one a second. */
const MATCH_BATCH = 50
/** How long a song MusicBrainz did not know waits before it is looked up again. */
const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Ties the connector songs in members' libraries to MusicBrainz: each song MusicBrainz knows gets
 * its recording and the album it is filed under, and one it does not know is marked as not found
 * until it is looked up again a week later. A playlist with automatic download is checked again
 * when any of its songs is newly matched, so those songs are queued.
 */
export async function matchMusicTracks(
  deps: Deps,
  now = new Date(),
  limit = MATCH_BATCH,
): Promise<{ matched: number; notFound: number }> {
  const tracks = await deps.musicCollectionsRepo.listTracksToMatch(
    new Date(now.getTime() - RECHECK_AFTER_MS).toISOString(),
    limit,
  )
  if (tracks.length === 0) return { matched: 0, notFound: 0 }
  const targets = await resolveMusicTargets(deps)
  const matchedIds: string[] = []
  let notFound = 0
  for (const track of tracks) {
    let candidates: Awaited<ReturnType<Deps['musicProvider']['findRecordings']>>
    try {
      candidates = await deps.musicProvider.findRecordings(targets, {
        title: track.title,
        artist: track.artists[0] ?? null,
      })
    } catch (error) {
      // MusicBrainz is unreachable or busy: the rest wait for the next run, unchecked.
      if (error instanceof MusicProviderError) break
      throw error
    }
    const match = matchRecording(
      {
        title: track.title,
        artists: track.artists,
        durationMs: track.durationMs,
        albumTitle: track.release?.title ?? null,
      },
      candidates,
    )
    await deps.musicCollectionsRepo.setMusicBrainzMatch(track.id, {
      recordingKey: match ? buildMusicBrainzMediaKey('recording', match.recordingMbid) : null,
      albumKey: match ? buildMusicBrainzMediaKey('release-group', match.releaseGroupMbid) : null,
      checkedAt: now.toISOString(),
    })
    if (match) matchedIds.push(track.id)
    else notFound += 1
  }
  if (matchedIds.length > 0) {
    for (const { userId, collectionId } of await deps.musicCollectionsRepo.listCollectionsWithTracks(matchedIds)) {
      await evaluateMusicCollectionSubscription(deps, userId, collectionId)
    }
  }
  return { matched: matchedIds.length, notFound }
}
