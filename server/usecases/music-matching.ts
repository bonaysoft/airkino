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
 * How long to wait before asking again after MusicBrainz says it is busy, which it does every few
 * requests even at its one-a-second rate. A song still unanswered after these ends the run.
 */
const BUSY_BACKOFF_MS = [2_000, 5_000]

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

type Candidates = Awaited<ReturnType<Deps['musicProvider']['findRecordings']>>

/** Looks a song up, waiting and asking again while MusicBrainz is busy; null when it stays unreachable. */
async function findCandidates(
  deps: Deps,
  targets: Awaited<ReturnType<typeof resolveMusicTargets>>,
  track: { title: string; artists: string[] },
  pause: (ms: number) => Promise<void>,
): Promise<Candidates | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await deps.musicProvider.findRecordings(targets, {
        title: track.title,
        artist: track.artists[0] ?? null,
      })
    } catch (error) {
      if (!(error instanceof MusicProviderError)) throw error
      const wait = BUSY_BACKOFF_MS[attempt]
      if (wait === undefined) return null
      await pause(wait)
    }
  }
}

/**
 * Ties the connector songs in members' libraries to MusicBrainz: each song MusicBrainz knows gets
 * its recording and the album it is filed under, and one it does not know is marked as not found
 * until it is looked up again a week later. Each playlist with automatic
 * requests then requests its newly matched songs.
 */
export async function matchMusicTracks(
  deps: Deps,
  now = new Date(),
  limit = MATCH_BATCH,
  pause: (ms: number) => Promise<void> = sleep,
): Promise<{ matched: number; notFound: number }> {
  const tracks = await deps.musicCollectionsRepo.listTracksToMatch(
    new Date(now.getTime() - RECHECK_AFTER_MS).toISOString(),
    limit,
  )
  if (tracks.length === 0) {
    await requestPlaylistSongs(deps)
    return { matched: 0, notFound: 0 }
  }
  const targets = await resolveMusicTargets(deps)
  const matchedIds: string[] = []
  let notFound = 0
  for (const track of tracks) {
    const candidates = await findCandidates(deps, targets, track, pause)
    // MusicBrainz stays unreachable: the rest wait for the next run, unchecked.
    if (candidates === null) break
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
  await requestPlaylistSongs(deps)
  return { matched: matchedIds.length, notFound }
}

/**
 * Each playlist with automatic requests requests its songs matched since, and those a previous
 * check left for later: one check requests a batch, so a long playlist is requested run by run.
 */
async function requestPlaylistSongs(deps: Deps): Promise<void> {
  for (const subscription of await deps.mediaSubscriptionsRepo.listEnabledMusicCollections()) {
    try {
      await evaluateMusicCollectionSubscription(deps, subscription.userId, subscription.subjectKey)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'music.playlist.requests.failed',
          subscriptionId: subscription.id,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
}
