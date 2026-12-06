// Songs fetched from the instance's music sources for a request (ADR 0016): what a run of
// fulfilment starts when it asks for a song (`FulfilmentRun.startSong`).

import { matchSourceSong } from '@server/domain/music-match'
import type { Env } from '@server/env'
import type { WantedSong } from '@server/modules/requests'
import { buildMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from './deps'
import { downloadableSong, startSourceSongDownload } from './music-downloads'
import { openMusicSources } from './music-sources'
import { type DownloadRecord, MusicResourceUnavailableError, type RequestRecord } from './ports'

/**
 * Searches the music sources that are on, in their order, for the song, and starts downloading
 * the first song a source serves in full that matches it. Null when no source has it. A member's
 * own sign-in never fetches audio.
 */
export async function startSongFromSources(
  deps: Deps,
  env: Env,
  request: Pick<RequestRecord, 'id' | 'requestedByUserId'>,
  song: WantedSong,
  idempotencyKey: string,
): Promise<DownloadRecord | null> {
  const recordingKey = buildMusicBrainzMediaKey('recording', song.recordingMbid)
  for (const source of await openMusicSources(deps, env)) {
    const found = await source.session
      .searchSongs([song.title, song.artists[0]].filter(Boolean).join(' '))
      .catch(() => [])
    const match = matchSourceSong(
      { title: song.title, artists: song.artists, lengthMs: song.lengthMs, disambiguation: song.disambiguation },
      found,
    )
    if (!match) continue
    // A song already matched to another recording, by a playlist, is not that recording.
    const known = await deps.songsRepo.findByMediaKey(match.mediaKey)
    if (known?.musicbrainz.recordingKey && known.musicbrainz.recordingKey !== recordingKey) continue
    const [itemId] = await deps.songsRepo.record([
      {
        provider: match.provider,
        externalId: match.externalId,
        title: match.title,
        artists: match.artists,
        coverUrl: match.coverUrl,
        durationMs: match.durationMs,
        album: null,
      },
    ])
    const now = Date.now()
    await deps.songsRepo.setMatch(itemId as string, { recordingKey, albumKey: song.albumKey, checkedAt: now }, now)
    const recorded = await deps.songsRepo.get(itemId as string)
    if (!recorded) continue
    const track = downloadableSong(recorded)
    try {
      return await startSourceSongDownload(deps, env, {
        userId: request.requestedByUserId,
        source,
        track,
        idempotencyKey,
        requestId: request.id,
      })
    } catch (error) {
      // This source cannot serve the full song; another one may.
      if (error instanceof MusicResourceUnavailableError) continue
      throw error
    }
  }
  return null
}
