import { askOnce, matchRecording, resolveMusicTargets } from '@server/modules/metadata'
import { buildMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from './deps'
import { checkRequestingPlaylists } from './playlist-requests'

const MATCH_BATCH = 50
const RECHECK_AFTER_MS = 7 * 24 * 60 * 60 * 1000
type Candidates = Awaited<ReturnType<Deps['musicProvider']['findRecordings']>>

async function findCandidates(
  deps: Deps,
  targets: Awaited<ReturnType<typeof resolveMusicTargets>>,
  track: { title: string; artists: string[] },
): Promise<Candidates | null> {
  return askOnce(() =>
    deps.musicProvider.findRecordings(targets, { title: track.title, artist: track.artists[0] ?? null }),
  )
}

export async function matchMusicTracks(
  deps: Deps,
  now = new Date(),
  limit = MATCH_BATCH,
): Promise<{ matched: number; notFound: number }> {
  const tracks = await deps.listedSongsRepo.listToMatch(now.getTime() - RECHECK_AFTER_MS, limit)
  if (tracks.length === 0) {
    await checkRequestingPlaylists(deps)
    return { matched: 0, notFound: 0 }
  }
  const targets = await resolveMusicTargets(deps)
  const matchedIds: string[] = []
  const matchedKeys: string[] = []
  let notFound = 0
  for (const track of tracks) {
    const candidates = await findCandidates(deps, targets, track)
    if (candidates === null) break
    const match = matchRecording(
      {
        title: track.title,
        artists: track.artists,
        durationMs: track.durationMs,
        albumTitle: track.album?.title ?? null,
      },
      candidates,
    )
    await deps.songsRepo.setMatch(
      track.id,
      {
        recordingKey: match ? buildMusicBrainzMediaKey('recording', match.recordingMbid) : null,
        albumKey: match ? buildMusicBrainzMediaKey('release-group', match.releaseGroupMbid) : null,
        checkedAt: now.getTime(),
      },
      now.getTime(),
    )
    if (match) {
      matchedIds.push(track.id)
      matchedKeys.push(track.mediaKey)
    } else notFound += 1
  }
  await deps.downloadUploadsRepo?.resumeFiling(matchedKeys)
  await checkRequestingPlaylists(deps)
  return { matched: matchedIds.length, notFound }
}
