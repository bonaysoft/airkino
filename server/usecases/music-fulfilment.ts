// Music requests filled by sources (ADR 0016). An album is searched on the indexers first; when
// none has it, or for a song, the instance's music sources are searched for each song and the song
// they serve is downloaded and filed under its MusicBrainz album.

import { matchSourceSong, pickAlbum } from '@server/domain/music-match'
import { type MusicSourceTargets, resolveMusicTargets } from '@server/modules/metadata'
import { buildMusicBrainzMediaKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { FulfilmentMessage } from '@shared/types'
import type { Deps } from './deps'
import { ACTIVE_DOWNLOAD } from './media-kinds/fetch'
import type { FulfilmentOutcome, FulfilmentRun } from './media-kinds/kind'
import { downloadableSong, startSourceSongDownload } from './music-downloads'
import { openMusicSources } from './music-sources'
import { askOnce } from './musicbrainz-busy'
import { type DownloadRecord, MusicResourceUnavailableError } from './ports'

/** How many songs of one album start from the music sources in one run. */
const SONGS_PER_RUN = 10
/** How many songs of one album are looked for on the music sources in one run, served or not. */
const SONG_SEARCHES_PER_RUN = 20
/** An album filled song by song is looked at again this soon, to complete it once every song is in. */
const SONG_PROGRESS_CHECK_MS = 30 * 60 * 1000

/** A MusicBrainz song to fetch: its recording, the album it is filed under, and what a source must match. */
interface WantedSong {
  recordingMbid: string
  albumKey: string
  title: string
  artists: string[]
  lengthMs: number | null
  disambiguation: string | null
}

// ─── Songs ──────────────────────────────────────────────────────────────────

/**
 * A song request: the song is fetched from the first music source that serves it, and the request
 * completes once the library holds it.
 */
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
  const download = await startSongFromSources(run, song, `request:${request.id}:${now}`)
  if (!download) return wait(run, 'no-release', now + interval)
  await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
  return { kind: 'started', downloadIds: [download.id] }
}

/**
 * The recording, with the album it is filed under: the one MusicBrainz lists it on first by the
 * album rules. `busy` when MusicBrainz cannot answer now.
 */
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

// ─── Albums ─────────────────────────────────────────────────────────────────

/**
 * Whether an album request is filled song by song: some of its songs came from the music sources,
 * or a release it downloaded left songs out. Its indexers are not searched again.
 */
export function fillingSongBySong(downloads: readonly DownloadRecord[]): boolean {
  return downloads.some((download) => download.resourceKind === 'music_track' || download.status === 'completed')
}

/**
 * An album no indexer has: each song the library does not hold, and that is not downloading, is
 * fetched from the music sources, a few per run. The request completes once the library holds the
 * album, and waits while some song no source serves is missing.
 */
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
  // Each run starts further along the album, so songs no source serves do not keep the rest waiting.
  const pending = missing.filter((item) => !coming.has(item.recordingMbid))
  const offset = pending.length > 0 ? Math.floor(now / SONG_PROGRESS_CHECK_MS) % pending.length : 0
  const rotated = [...pending.slice(offset), ...pending.slice(0, offset)]
  for (const song of rotated.slice(0, SONG_SEARCHES_PER_RUN)) {
    if (started.length >= SONGS_PER_RUN) break
    const download = await startSongFromSources(run, song, `request:${request.id}:song:${song.recordingMbid}:${now}`)
    if (download) started.push(download.id)
    else unserved += 1
  }
  if (started.length === 0 && coming.size === 0) return wait(run, 'no-release', now + interval)
  // Some songs are on their way: look again soon to start the rest and complete the album.
  const stuck = unserved > 0 && started.length === 0
  await run.note({
    fulfilment: stuck ? 'waiting' : null,
    fulfilmentMessage: stuck ? 'no-release' : null,
    lastSearchedAt: now,
    nextSearchAt: now + SONG_PROGRESS_CHECK_MS,
  })
  return started.length > 0 ? { kind: 'started', downloadIds: started } : { kind: 'skipped' }
}

/** The recordings of the songs a request's running downloads fetch. */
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

// ─── Sources ────────────────────────────────────────────────────────────────

/**
 * Searches the music sources that are on, in their order, for the song, and starts downloading
 * the first song a source serves in full that matches it. Null when no source has it. A member's
 * own sign-in never fetches audio.
 */
async function startSongFromSources(
  run: FulfilmentRun,
  song: WantedSong,
  idempotencyKey: string,
): Promise<DownloadRecord | null> {
  const { deps, env, request } = run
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

// ─── Helpers ────────────────────────────────────────────────────────────────

/** MusicBrainz stays busy: the request is looked at again soon, as it stands. */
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
