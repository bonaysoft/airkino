import type { Env } from '@server/env'
import { matchSourceSong } from '@server/modules/metadata'
import { buildMusicBrainzMediaKey } from '@shared/media-key'
import { type DownloadRecord, MusicResourceUnavailableError, type WantedSong } from '../ports'
import type { Deps } from './deps'
import { downloadableSong, startSourceSongDownload } from './music-downloads'
import { openMusicSources } from './music-sources'

export async function startSongFromSources(
  deps: Deps,
  env: Env,
  request: { id: string; requestedByUserId: string },
  song: WantedSong,
  idempotencyKey: string,
  excluded?: ReadonlySet<string>,
): Promise<DownloadRecord | null> {
  const recordingKey = buildMusicBrainzMediaKey('recording', song.recordingMbid)
  for (const source of await openMusicSources(deps, env)) {
    const found = await source.session
      .searchSongs([song.title, song.artists[0]].filter(Boolean).join(' '))
      .catch(() => [])
    const match = matchSourceSong(
      { title: song.title, artists: song.artists, lengthMs: song.lengthMs, disambiguation: song.disambiguation },
      found.filter((item) => !excluded?.has(item.mediaKey)),
    )
    if (!match) continue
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
        forUserId: request.requestedByUserId,
      })
    } catch (error) {
      if (error instanceof MusicResourceUnavailableError) continue
      throw error
    }
  }
  return null
}
