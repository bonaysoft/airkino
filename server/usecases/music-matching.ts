import { matchRecording } from '@server/domain/music-match'
import { resolveMusicTargets } from '@server/modules/metadata'
import { buildMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from './deps'
import { askOnce } from './musicbrainz-busy'
import { checkPlaylistRequests } from './playlist-requests'

/** How many songs one run looks up; MusicBrainz answers about one a second. */
const MATCH_BATCH = 50
/** How long a song MusicBrainz did not know waits before it is looked up again. */
const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000
type Candidates = Awaited<ReturnType<Deps['musicProvider']['findRecordings']>>

/** Looks a song up once; null when MusicBrainz cannot answer, so a later run asks again. */
async function findCandidates(
  deps: Deps,
  targets: Awaited<ReturnType<typeof resolveMusicTargets>>,
  track: { title: string; artists: string[] },
): Promise<Candidates | null> {
  return askOnce(() =>
    deps.musicProvider.findRecordings(targets, { title: track.title, artist: track.artists[0] ?? null }),
  )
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
  const matchedKeys: string[] = []
  let notFound = 0
  for (const track of tracks) {
    const candidates = await findCandidates(deps, targets, track)
    // MusicBrainz cannot answer now: the rest wait for the next run, unchecked.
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
    if (match) {
      matchedIds.push(track.id)
      matchedKeys.push(track.mediaKey)
    } else notFound += 1
  }
  // A song archived before it was matched is filed under its album at the backfill's next run.
  await deps.downloadUploadsRepo?.resumeFiling(matchedKeys)
  await requestPlaylistSongs(deps)
  return { matched: matchedIds.length, notFound }
}

/**
 * Each playlist with automatic requests requests its songs matched since, and those a previous
 * check left for later: one check requests a batch, so a long playlist is requested run by run.
 */
async function requestPlaylistSongs(deps: Deps): Promise<void> {
  for (const playlist of await deps.musicCollectionsRepo.listWithAutomaticRequests()) {
    try {
      await checkPlaylistRequests(deps, playlist.userId, playlist.id)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'music.playlist.requests.failed',
          collectionId: playlist.id,
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
}
