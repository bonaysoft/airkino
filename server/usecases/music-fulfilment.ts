// Music requests filled by sources (ADR 0016). An album is searched on the indexers first, by
// request-fulfilment; when none has it, or for a song, the music connectors are searched for each
// song and the song they serve is downloaded and filed under its MusicBrainz album. A followed
// artist turns each album of theirs it wants into an album request.

import { ConnectorCredentialsUnreadableError, decryptConnectorPayload } from '@server/domain/connector-credentials'
import { matchSourceSong, pickAlbum } from '@server/domain/music-match'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { Env } from '@server/env'
import { buildMusicBrainzMediaKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { FulfilmentMessage } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { startSourceSongDownload } from './music-downloads'
import { musicPlatformCanDownload } from './music-platforms'
import { askWhileBusy } from './musicbrainz-busy'
import { notifyDownloadCompleted } from './notifications'
import {
  type ConnectorRecord,
  type DownloadRecord,
  MusicResourceUnavailableError,
  type MusicSourceTargets,
  type RequestRecord,
} from './ports'

/** How many songs of one album start from the connectors in one run. */
const SONGS_PER_RUN = 10
/** How many songs of one album are looked for on the connectors in one run, served or not. */
const SONG_SEARCHES_PER_RUN = 20
/** An album filled song by song is looked at again this soon, to complete it once every song is in. */
const SONG_PROGRESS_CHECK_MS = 30 * 60 * 1000
/** How often a followed artist is checked for new albums. */
const ARTIST_CHECK_MS = 24 * 60 * 60 * 1000
const ACTIVE_DOWNLOAD = new Set(['queued', 'submitting', 'submitted', 'submissionUnknown', 'running'])

export type MusicFulfilment =
  | { kind: 'started'; downloadIds: string[] }
  | { kind: 'waiting'; message: FulfilmentMessage }
  | { kind: 'skipped' }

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
 * A song request: completed at once when the library holds the song; otherwise the song is
 * fetched from the first music connector that serves it, and that download completes the request.
 */
export async function fulfilSongRequest(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  now: number,
  interval: number,
): Promise<MusicFulfilment> {
  const parsed = parseMusicBrainzMediaKey(request.mediaKey)
  if (parsed?.resourceType !== 'recording') return { kind: 'skipped' }
  const targets = await resolveMusicTargets(deps)
  const song = await wantedSong(deps, targets, parsed.mbid)
  if (song === 'busy') return later(deps, request, now)
  if (!song) return wait(deps, request, now, 'no-release', now + interval)
  if (await libraryHolds(deps, song.albumKey, [song.recordingMbid])) {
    await completeRequest(deps, request, now)
    return { kind: 'skipped' }
  }
  const download = await startSongFromSources(deps, env, request, song, `request:${request.id}:${now}`)
  if (!download) return wait(deps, request, now, 'no-release', now + interval)
  await deps.requestsRepo.attachDownload(request.id, download.id, now, {
    title: download.spec.title ?? song.title,
    indexerId: null,
    grade: null,
    nextSearchAt: null,
  })
  return { kind: 'started', downloadIds: [download.id] }
}

/**
 * The recording, with the album it is filed under: the one MusicBrainz lists it on first by the
 * album rules. `busy` when MusicBrainz stays busy.
 */
async function wantedSong(
  deps: Deps,
  targets: MusicSourceTargets,
  recordingMbid: string,
): Promise<WantedSong | null | 'busy'> {
  const recording = await askWhileBusy(() =>
    deps.musicProvider.recording(targets, buildMusicBrainzMediaKey('recording', recordingMbid)),
  )
  if (!recording) return 'busy'
  const artists = recording.artists.map((artist) => artist.name)
  const candidates = await askWhileBusy(() =>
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

/** Whether an album request is being filled song by song, so the indexers are not searched again. */
export async function fillingSongBySong(deps: Deps, request: RequestRecord): Promise<boolean> {
  const downloads = await deps.downloadsRepo.listByIdempotencyPrefix(
    request.requestedByUserId,
    `request:${request.id}:song:`,
  )
  return downloads.length > 0
}

/**
 * An album no indexer has: each song the library does not hold, and that is not downloading,
 * is fetched from the music connectors, a few per run. The request is completed once the library
 * holds every song, and waits while some song no connector serves is missing.
 */
export async function fulfilAlbumFromSources(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  now: number,
  interval: number,
): Promise<MusicFulfilment> {
  const targets = await resolveMusicTargets(deps)
  const album = await askWhileBusy(() => deps.musicProvider.details(targets, request.mediaKey))
  if (!album) return later(deps, request, now)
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
  if (songs.length === 0) return wait(deps, request, now, 'no-release', now + interval)
  const held = new Set(
    (await deps.musicLibraryRepo.listTracks(albumKey)).flatMap((row) =>
      row.recordingKey ? [parseMusicBrainzMediaKey(row.recordingKey)?.mbid ?? ''] : [],
    ),
  )
  const prefix = `request:${request.id}:song:`
  const coming = new Set(
    (await deps.downloadsRepo.listByIdempotencyPrefix(request.requestedByUserId, prefix))
      .filter((download) => ACTIVE_DOWNLOAD.has(download.status))
      .map((download) => download.idempotencyKey.slice(prefix.length).split(':')[0]),
  )
  const missing = songs.filter((song) => !held.has(song.recordingMbid))
  if (missing.length === 0) {
    await completeRequest(deps, request, now)
    return { kind: 'skipped' }
  }
  const started: string[] = []
  let unserved = 0
  // Each run starts further along the album, so songs no connector serves do not keep the rest waiting.
  const pending = missing.filter((item) => !coming.has(item.recordingMbid))
  const offset = pending.length > 0 ? Math.floor(now / SONG_PROGRESS_CHECK_MS) % pending.length : 0
  const rotated = [...pending.slice(offset), ...pending.slice(0, offset)]
  for (const song of rotated.slice(0, SONG_SEARCHES_PER_RUN)) {
    if (started.length >= SONGS_PER_RUN) break
    const download = await startSongFromSources(deps, env, request, song, `${prefix}${song.recordingMbid}:${now}`)
    if (download) started.push(download.id)
    else unserved += 1
  }
  if (started.length === 0 && coming.size === 0) {
    return wait(deps, request, now, 'no-release', now + interval)
  }
  // Some songs are on their way: look again soon to start the rest and complete the album.
  await deps.requestsRepo.setFulfilment(
    request.id,
    {
      fulfilment: unserved > 0 && started.length === 0 ? 'waiting' : null,
      fulfilmentMessage: unserved > 0 && started.length === 0 ? 'no-release' : null,
      lastSearchedAt: now,
      nextSearchAt: now + SONG_PROGRESS_CHECK_MS,
    },
    now,
  )
  return started.length > 0 ? { kind: 'started', downloadIds: started } : { kind: 'skipped' }
}

// ─── Artists ────────────────────────────────────────────────────────────────

/**
 * A followed artist: each of their albums and EPs the follow wants, which the follower has never
 * requested (a withdrawn one stays withdrawn) and the library does not hold, becomes an approved
 * album request of the follower, searched by the next scheduled run. Checked again once a day.
 */
export async function fulfilFollowedArtist(deps: Deps, request: RequestRecord, now: number): Promise<string[]> {
  const targets = await resolveMusicTargets(deps)
  const artist = await deps.musicProvider.artist(targets, request.mediaKey)
  const since = new Date(request.createdAt).toISOString().slice(0, 10)
  const wanted = artist.albums.filter(
    (album) => request.followScope === 'all' || Boolean(album.firstReleaseDate && album.firstReleaseDate >= since),
  )
  const asked = new Set(
    (
      await deps.requestsRepo.listForRequester(
        request.requestedByUserId,
        wanted.map((album) => album.mediaKey),
        { includeWithdrawn: true },
      )
    ).map((item) => item.mediaKey),
  )
  const made: string[] = []
  for (const album of wanted) {
    if (asked.has(album.mediaKey) || (await deps.musicLibraryRepo.findAlbum(album.mediaKey))) continue
    const created = await deps.requestsRepo.create({
      id: generateUuidV7(),
      requestedByUserId: request.requestedByUserId,
      mediaKey: album.mediaKey,
      seasonNumber: null,
      display: {
        title: album.title,
        year: album.releaseYear,
        imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl ?? null,
      },
      createdAt: now,
      // The follow was approved, so what it brings is too.
      status: 'approved',
    })
    if (!created) continue
    made.push(created.id)
    await deps.requestsRepo.setFulfilment(
      created.id,
      { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: null, nextSearchAt: now },
      now,
    )
  }
  await deps.requestsRepo.setFulfilment(
    request.id,
    { fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: now + ARTIST_CHECK_MS },
    now,
  )
  return made
}

// ─── Sources ────────────────────────────────────────────────────────────────

/**
 * Searches the music connectors for the song, the requester's first, and starts downloading the
 * first song a connector serves that matches it. Null when no connector has it.
 */
async function startSongFromSources(
  deps: Deps,
  env: Env,
  request: RequestRecord,
  song: WantedSong,
  idempotencyKey: string,
): Promise<DownloadRecord | null> {
  const recordingKey = buildMusicBrainzMediaKey('recording', song.recordingMbid)
  for (const connector of await sourceConnectors(deps, request.requestedByUserId)) {
    const platform = deps.musicPlatforms.get(connector.kind)
    if (!platform || !connector.credentialsEncrypted) continue
    let credentials: unknown
    try {
      credentials = await decryptConnectorPayload(env.connectorCredentialsSecret, connector.credentialsEncrypted)
    } catch (error) {
      // Its sign-in no longer opens; its sync asks the member to sign in again. Another may serve it.
      if (error instanceof ConnectorCredentialsUnreadableError) continue
      throw error
    }
    const session = platform.open(credentials)
    const found = await session.searchSongs([song.title, song.artists[0]].filter(Boolean).join(' ')).catch(() => [])
    const match = matchSourceSong(
      { title: song.title, artists: song.artists, lengthMs: song.lengthMs, disambiguation: song.disambiguation },
      found,
    )
    if (!match) continue
    // A song already matched to another recording, by a playlist, is not that recording.
    const known = await deps.musicCollectionsRepo.getTrackByMediaKey(match.mediaKey)
    if (known?.musicbrainz.recordingKey && known.musicbrainz.recordingKey !== recordingKey) continue
    const track = await deps.musicCollectionsRepo.saveSourceTrack(
      {
        provider: match.provider,
        externalId: match.externalId,
        mediaKey: match.mediaKey,
        title: match.title,
        artists: match.artists,
        coverUrl: match.coverUrl,
        durationMs: match.durationMs,
        isrcs: match.isrcs,
      },
      {
        recordingKey,
        albumKey: song.albumKey,
        checkedAt: new Date().toISOString(),
      },
    )
    try {
      return await startSourceSongDownload(deps, env, {
        userId: request.requestedByUserId,
        connector,
        track,
        idempotencyKey,
      })
    } catch (error) {
      // This connector cannot serve the full song; another one may.
      if (error instanceof MusicResourceUnavailableError) continue
      throw error
    }
  }
  return null
}

/**
 * Music connectors that download songs and are still signed in, the requester's first, then the
 * other members'. One whose last sync failed is still a source: only a lost sign-in rules it out.
 */
async function sourceConnectors(deps: Deps, userId: string): Promise<ConnectorRecord[]> {
  const usable = (connector: ConnectorRecord) =>
    connector.enabled &&
    connector.status !== 'reauth_required' &&
    Boolean(connector.credentialsEncrypted) &&
    musicPlatformCanDownload(deps.musicPlatforms.get(connector.kind))
  const all = (await deps.connectorsRepo.listEnabled()).filter(usable)
  return [...all.filter((connector) => connector.userId === userId), ...all.filter((c) => c.userId !== userId)]
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function libraryHolds(deps: Deps, albumKey: string, recordingMbids: string[]): Promise<boolean> {
  const held = new Set(
    (await deps.musicLibraryRepo.listTracks(albumKey)).flatMap((row) => (row.recordingKey ? [row.recordingKey] : [])),
  )
  return recordingMbids.every((mbid) => held.has(buildMusicBrainzMediaKey('recording', mbid)))
}

async function completeRequest(deps: Deps, request: RequestRecord, now: number): Promise<void> {
  const completed = await deps.requestsRepo.transition(request.id, 'approved', { status: 'completed' }, now)
  if (completed)
    await notifyDownloadCompleted(deps, { id: request.id, idempotencyKey: `request:${request.id}` }, [request.id])
}

/** MusicBrainz stays busy: the request is looked at again soon, as it stands. */
async function later(deps: Deps, request: RequestRecord, now: number): Promise<MusicFulfilment> {
  await deps.requestsRepo.setFulfilment(
    request.id,
    {
      fulfilment: request.fulfilment,
      fulfilmentMessage: request.fulfilmentMessage,
      lastSearchedAt: now,
      nextSearchAt: now + SONG_PROGRESS_CHECK_MS,
    },
    now,
  )
  return { kind: 'skipped' }
}

async function wait(
  deps: Deps,
  request: RequestRecord,
  now: number,
  message: FulfilmentMessage,
  nextSearchAt: number,
): Promise<MusicFulfilment> {
  await deps.requestsRepo.setFulfilment(
    request.id,
    { fulfilment: 'waiting', fulfilmentMessage: message, lastSearchedAt: now, nextSearchAt },
    now,
  )
  return { kind: 'waiting', message }
}
