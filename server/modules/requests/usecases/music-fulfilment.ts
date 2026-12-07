import type { DownloadRecord } from '@server/modules/acquisition'
import { askOnce, type MusicSourceTargets, pickAlbum, resolveMusicTargets } from '@server/modules/metadata'
import { buildMusicBrainzMediaKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { FulfilmentMessage } from '@shared/types/requests'
import { ACTIVE_DOWNLOAD } from './kinds/fetch'
import type { FulfilmentOutcome, FulfilmentRun, RequestKindDeps, WantedSong } from './kinds/kind'

type Deps = RequestKindDeps

const SONGS_PER_RUN = 10
const SONG_SEARCHES_PER_RUN = 20
const SONG_PROGRESS_CHECK_MS = 30 * 60 * 1000

export async function fulfilSongRequest(run: FulfilmentRun): Promise<FulfilmentOutcome> {
  const { deps, request, now, interval } = run
  const parsed = parseMusicBrainzMediaKey(request.mediaKey)
  if (parsed?.resourceType !== 'recording') return { kind: 'skipped' }
  const [newest] = await run.downloads()
  if (newest && ACTIVE_DOWNLOAD.has(newest.status)) {
    await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
    return { kind: 'skipped' }
  }
  const song = await wantedSong(deps, await resolveMusicTargets(deps), parsed.mbid)
  if (song === 'busy') return later(run)
  if (!song) return wait(run, 'no-release', now + interval)
  const download = await run.startSong(song, `request:${request.id}:${now}`)
  if (!download) return wait(run, 'no-release', now + interval)
  await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
  return { kind: 'started', downloadIds: [download.id] }
}

async function wantedSong(
  deps: Deps,
  targets: MusicSourceTargets,
  recordingMbid: string,
): Promise<WantedSong | null | 'busy'> {
  const recording = await askOnce(() =>
    deps.musicProvider.recording(targets, buildMusicBrainzMediaKey('recording', recordingMbid)),
  )
  if (!recording) return 'busy'
  const artists = recording.artists.map((artist) => artist.name)
  const candidates = await askOnce(() =>
    deps.musicProvider.findRecordings(targets, { title: recording.title, artist: artists[0] ?? null }),
  )
  if (!candidates) return 'busy'
  const candidate = candidates.find((item) => item.mbid === recordingMbid)
  const releaseGroupMbid = candidate ? pickAlbum(candidate, null) : null
  if (!candidate || !releaseGroupMbid) return null
  return {
    recordingMbid,
    albumKey: buildMusicBrainzMediaKey('release-group', releaseGroupMbid),
    title: recording.title,
    artists,
    lengthMs: recording.durationMs,
    disambiguation: candidate.disambiguation,
  }
}

export function fillingSongBySong(downloads: readonly DownloadRecord[]): boolean {
  return downloads.some((download) => download.resourceKind === 'music_track' || download.status === 'completed')
}

export async function fulfilAlbumFromSources(run: FulfilmentRun): Promise<FulfilmentOutcome> {
  const { deps, request, now, interval } = run
  const targets = await resolveMusicTargets(deps)
  const album = await askOnce(() => deps.musicProvider.details(targets, request.mediaKey))
  if (!album) return later(run)
  const albumKey = buildMusicBrainzMediaKey('release-group', album.releaseGroupMbid)
  const albumArtists = album.artists.map((artist) => artist.name)
  const songs: WantedSong[] = album.media.flatMap((medium) =>
    medium.tracks.flatMap((track) =>
      track.recordingMbid
        ? [
            {
              recordingMbid: track.recordingMbid,
              albumKey,
              title: track.title,
              artists: albumArtists,
              lengthMs: track.lengthMs,
              disambiguation: null,
            },
          ]
        : [],
    ),
  )
  if (songs.length === 0) return wait(run, 'no-release', now + interval)
  const held = new Set(
    (await deps.musicLibraryRepo.listTracks(albumKey)).flatMap((row) =>
      row.recordingKey ? [parseMusicBrainzMediaKey(row.recordingKey)?.mbid ?? ''] : [],
    ),
  )
  const coming = await comingRecordings(deps, await run.downloads())
  const missing = songs.filter((song) => !held.has(song.recordingMbid))
  if (missing.length === 0) {
    if (await run.completeIfHeld()) return { kind: 'skipped' }
    return wait(run, 'no-release', now + interval)
  }
  const started: string[] = []
  let unserved = 0
  const pending = missing.filter((item) => !coming.has(item.recordingMbid))
  const offset = pending.length > 0 ? Math.floor(now / SONG_PROGRESS_CHECK_MS) % pending.length : 0
  const rotated = [...pending.slice(offset), ...pending.slice(0, offset)]
  for (const song of rotated.slice(0, SONG_SEARCHES_PER_RUN)) {
    if (started.length >= SONGS_PER_RUN) break
    const download = await run.startSong(song, `request:${request.id}:song:${song.recordingMbid}:${now}`)
    if (download) started.push(download.id)
    else unserved += 1
  }
  if (started.length === 0 && coming.size === 0) return wait(run, 'no-release', now + interval)
  const stuck = unserved > 0 && started.length === 0
  await run.note({
    fulfilment: stuck ? 'waiting' : null,
    fulfilmentMessage: stuck ? 'no-release' : null,
    lastSearchedAt: now,
    nextSearchAt: now + SONG_PROGRESS_CHECK_MS,
  })
  return started.length > 0 ? { kind: 'started', downloadIds: started } : { kind: 'skipped' }
}

async function comingRecordings(deps: Deps, downloads: readonly DownloadRecord[]): Promise<Set<string>> {
  const coming = new Set<string>()
  for (const download of downloads) {
    if (download.resourceKind !== 'music_track' || !ACTIVE_DOWNLOAD.has(download.status)) continue
    const track = await deps.songsRepo.findByMediaKey(download.resourceKey)
    const mbid = track?.musicbrainz.recordingKey ? parseMusicBrainzMediaKey(track.musicbrainz.recordingKey)?.mbid : null
    if (mbid) coming.add(mbid)
  }
  return coming
}

async function later(run: FulfilmentRun): Promise<FulfilmentOutcome> {
  const { request, now } = run
  await run.note({
    fulfilment: request.fulfilment,
    fulfilmentMessage: request.fulfilmentMessage,
    lastSearchedAt: now,
    nextSearchAt: now + SONG_PROGRESS_CHECK_MS,
  })
  return { kind: 'skipped' }
}

async function wait(run: FulfilmentRun, message: FulfilmentMessage, nextSearchAt: number): Promise<FulfilmentOutcome> {
  await run.note({ fulfilment: 'waiting', fulfilmentMessage: message, lastSearchedAt: run.now, nextSearchAt })
  return { kind: 'waiting', message }
}
