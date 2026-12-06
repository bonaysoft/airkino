// Music: MusicBrainz albums, filed as a track (Audio) of its album (MusicAlbum) under the album's
// artist (MusicArtist). Filing an album's first file lists all its tracks, the rest virtual until
// their files arrive, so an album is held once each of its tracks is.

import {
  type AlbumTrack,
  audioFormat,
  isAudioFile,
  placeAudioFile,
  readAudioResolution,
} from '@server/domain/music-file'
import { ResourceUpstreamError } from '@server/kernel/errors'
import { IndexerNotConfiguredError } from '@server/modules/acquisition'
import {
  albumKey,
  albumTrackKey,
  artistKey,
  type CatalogNode,
  type ExternalId,
  type FilePlacement,
  PROVIDERS,
} from '@server/modules/library'
import { resolveMusicTargets } from '@server/modules/metadata'
import { RequestItemInvalidError } from '@server/modules/requests'
import {
  buildMusicBrainzMediaKey,
  musicRequestTarget,
  parseMusicBrainzArtistKey,
  parseMusicBrainzMediaKey,
} from '@shared/media-key'
import type { MusicAlbumDetails, MusicRecordingDetails } from '@shared/types'
import type { Deps } from '../deps'
import { readMusicAlbum, readMusicRecording } from '../music-detail'
import { completeAlbumCover } from '../music-files'
import { fillingSongBySong, fulfilAlbumFromSources, fulfilSongRequest } from '../music-fulfilment'
import type { DownloadRecord } from '../ports'
import { ACTIVE_DOWNLOAD } from './fetch'
import type { MediaKind } from './kind'

const TICKS_PER_MS = 10_000

/** An album, as the catalog knows it or as MusicBrainz describes it. */
interface Album {
  releaseGroupMbid: string
  title: string
  artist: string | null
  artistMbid: string | null
  releaseYear: string | null
  coverUrl: string | null
  genres: string[]
  tracks: AlbumTrack[]
  /** The edition a request named, kept as a second id of the album. */
  releaseMbid: string | null
  /** The catalog already knows the album and its tracks. */
  known: boolean
}

/** Whether a media key is a MusicBrainz album or album edition. */
export function isAlbumKey(mediaKey: string): boolean {
  const key = parseMusicBrainzMediaKey(mediaKey)
  return key?.resourceType === 'release-group' || key?.resourceType === 'release'
}

export const musicKind: MediaKind = {
  id: 'music',

  owns({ mediaKey, category }) {
    return isAlbumKey(mediaKey) || category === 'airkino:music'
  },

  async archiveSubject(deps, download) {
    const fallback = download.spec.title || download.id
    if (isAlbumKey(download.resourceKey)) {
      // An album request: `Music/Artist/Album (Year)/…`, keeping the release's own disc folders.
      const folder = await albumArchiveFolder(deps, download.resourceKey)
      return { kind: 'files', folder: folder ?? `Music/${fallback}`, accept: ['audio'] }
    }
    const songAlbumKey = await musicTrackAlbumKey(deps, download)
    if (!songAlbumKey) return null
    // A song from a music connector: filed under the MusicBrainz album it was matched to.
    const folder = await albumArchiveFolder(deps, songAlbumKey)
    return folder ? { kind: 'files', folder, accept: ['audio'] } : null
  },

  async locate(deps, source) {
    if (source.from !== 'download') return null
    const { file } = source
    if (!this.owns(file) || !isAudioFile(file.fileName, file.contentType)) return null
    const target = await musicFileTarget(deps, file.mediaKey)
    if (!target) return null
    const album = await albumOf(deps, target.albumKey)
    const listed = target.recordingKey ? album.tracks.find((track) => track.recordingKey === target.recordingKey) : null
    const placed = listed
      ? { ...listed, format: audioFormat(file.fileName) }
      : placeAudioFile(file.objectKey, album.tracks)
    const resolution = readAudioResolution(placed.format, file.releaseTitle, file.objectKey)
    const { items, siblings } = albumPlacement(album, placed)
    return {
      collection: 'music',
      items,
      siblings,
      mediaInfo: {
        ...(resolution.bitDepth !== null ? { bitDepth: resolution.bitDepth } : {}),
        ...(resolution.sampleRateHz !== null ? { sampleRate: resolution.sampleRateHz } : {}),
      },
    } satisfies FilePlacement
  },

  async searchPlan(deps, request) {
    const album = await deps.musicProvider.details(await resolveMusicTargets(deps), request.mediaKey)
    const query = [album.artist, album.title].filter(Boolean).join(' ')
    return {
      display: { title: album.title, year: album.releaseYear, imageUrl: album.coverArt.frontThumbnailUrl ?? null },
      mediaKind: 'music',
      target: { kind: 'music' },
      inputs: [
        { query, searchType: 'audiosearch', categories: [3000, 3040] },
        { query, searchType: 'audiosearch' },
      ],
      unreleased: false,
    }
  },

  itemKey(mediaKey) {
    const key = parseMusicBrainzMediaKey(mediaKey)
    if (key?.resourceType === 'release-group') return albumKey(key.mbid)
    if (key?.resourceType === 'release')
      return { type: 'MusicAlbum', provider: PROVIDERS.musicbrainzRelease, externalId: key.mbid }
    if (key?.resourceType === 'recording')
      return { type: 'Audio', provider: PROVIDERS.musicbrainzRecording, externalId: key.mbid }
    const artist = parseMusicBrainzArtistKey(mediaKey)
    return artist ? artistKey(artist) : null
  },

  async itemOf(deps, mediaKey, options) {
    const key = parseMusicBrainzMediaKey(mediaKey)
    if (key?.resourceType === 'recording') return songItem(deps, mediaKey, options?.read?.song)
    if (!isAlbumKey(mediaKey)) throw new Error(`Not an album or song key: ${mediaKey}`)
    const album = await albumOf(deps, mediaKey, options?.read?.album)
    const [first] = album.tracks
    // An album is described with its tracks, so a track of it a member likes is already known.
    const placement = first ? albumPlacement(album, first) : { items: albumNodes(album) }
    const ids = await deps.libraryCatalog.describe({ collection: 'music', ...placement })
    return ids[albumNodes(album).length - 1] as string
  },

  // An album's cover has a refresher of its own (`refreshAlbumCovers`); the listing reads no other card.
  async refresh() {},

  requestedItem({ mediaKey, seasonNumber, bookFormat }) {
    const target = musicRequestTarget(mediaKey)
    if (!target) return null
    if (target === 'artist') throw new RequestItemInvalidError('An artist is followed, not requested.')
    if (seasonNumber !== undefined) throw new RequestItemInvalidError('Only a series takes a season.')
    if (bookFormat) throw new RequestItemInvalidError('Only a book takes a format.')
    return this.itemKey(mediaKey)
  },

  async describeRequested(deps, { mediaKey, albumKey: matched }) {
    if (musicRequestTarget(mediaKey) === 'song') {
      // A song matched to its album already (a playlist's) is placed from the album alone.
      if (matched) {
        const album = await albumOf(deps, matched)
        const track = album.tracks.find((candidate) => candidate.recordingKey === mediaKey)
        if (track)
          return (await deps.libraryCatalog.describe({ collection: 'music', ...albumPlacement(album, track) })).at(
            -1,
          ) as string
      }
      const song = await readMusicRecording(deps, mediaKey)
      if (!song.album) throw new RequestItemInvalidError('MusicBrainz lists this song on no album.')
      return songItem(deps, mediaKey, song)
    }
    // The album with each of its tracks, so it is held once every track is.
    const album = await albumOf(deps, mediaKey)
    const [first] = album.tracks
    if (!first) throw new ResourceUpstreamError('Complete album details are unavailable.')
    const ids = await deps.libraryCatalog.describe({ collection: 'music', ...albumPlacement(album, first) })
    return ids[albumNodes(album).length - 1] as string
  },

  alsoCompletedBy() {
    return []
  },

  async requestPlans(deps, request) {
    // A song comes from the music sources alone.
    return musicRequestTarget(request.mediaKey) === 'song'
      ? []
      : [await this.searchPlan(deps, request, { bookFormat: 'ebook' })]
  },

  async fulfil(run) {
    if (musicRequestTarget(run.request.mediaKey) === 'song') return fulfilSongRequest(run)
    const downloads = await run.downloads()
    const [newest] = downloads
    if (newest?.resourceKind === 'release' && ACTIVE_DOWNLOAD.has(newest.status)) {
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: run.now, nextSearchAt: null })
      return { kind: 'skipped' }
    }
    // An album coming song by song keeps doing so (ADR 0016).
    if (fillingSongBySong(downloads)) return fulfilAlbumFromSources(run)
    let found: Awaited<ReturnType<typeof run.find>>
    try {
      found = await run.find(await this.requestPlans(run.deps, run.request))
    } catch (error) {
      // An instance with no music indexer gets its albums from the music sources alone.
      if (error instanceof IndexerNotConfiguredError) return fulfilAlbumFromSources(run)
      throw error
    }
    // Only when the indexers answered and none has the album are its songs fetched from the
    // music sources: an indexer that is down may have it once it is back.
    if (!found.outcome.choice && found.outcome.answered) {
      const fromSources = await fulfilAlbumFromSources(run)
      if (fromSources.kind !== 'waiting') return fromSources
    }
    return run.take(found)
  },

  async followUp(run) {
    await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: run.now, nextSearchAt: null })
    return { kind: 'skipped' }
  },

  async followUpAt() {
    return null
  },

  downloadCategory() {
    return null
  },
}

/**
 * The item of a MusicBrainz song: the track of its album, so it is held once the album's file for
 * it is; a song MusicBrainz files on no album is an item of its own.
 */
async function songItem(deps: Deps, recordingKey: string, read?: MusicRecordingDetails): Promise<string> {
  const song = read ?? (await readMusicRecording(deps, recordingKey))
  const mbid = parseMusicBrainzMediaKey(recordingKey)?.mbid as string
  if (!song.album) {
    const ids = await deps.libraryCatalog.describe({
      collection: 'music',
      items: [
        {
          key: { type: 'Audio', provider: PROVIDERS.musicbrainzRecording, externalId: mbid },
          card: {
            title: song.title,
            ...(song.durationMs !== null ? { runtimeTicks: song.durationMs * TICKS_PER_MS } : {}),
            details: { creators: song.artists.map((artist) => artist.name) },
          },
        },
      ],
    })
    return ids.at(-1) as string
  }
  const album = await albumOf(deps, buildMusicBrainzMediaKey('release-group', song.album.releaseGroupMbid))
  const listed = album.tracks.find((track) => track.recordingKey === recordingKey)
  // A recording the album's edition does not list goes on the album by its own title.
  const placed = listed ?? {
    discNumber: 1,
    trackNumber: null,
    title: song.title,
    recordingKey,
    durationMs: song.durationMs,
  }
  const ids = await deps.libraryCatalog.describe({ collection: 'music', ...albumPlacement(album, placed) })
  return ids.at(-1) as string
}

/**
 * The items a track of an album goes under, and the album's other tracks beside it; an album the
 * catalog already knows is not described again.
 */
function albumPlacement(
  album: Album,
  placed: Pick<AlbumTrack, 'discNumber' | 'title' | 'recordingKey' | 'durationMs'> & { trackNumber: number | null },
): Pick<FilePlacement, 'items' | 'siblings'> {
  const items: CatalogNode[] = [...albumNodes(album), trackNode(album, placed)]
  const siblings = album.known
    ? []
    : album.tracks
        .filter((track) => track.discNumber !== placed.discNumber || track.trackNumber !== placed.trackNumber)
        .map((track) => trackNode(album, track))
  return { items, siblings }
}

/** The album's artist, when MusicBrainz names one, and the album; a known album is not described again. */
function albumNodes(album: Album): CatalogNode[] {
  const albumNode: CatalogNode = {
    key: albumKey(album.releaseGroupMbid),
    ...(album.releaseMbid
      ? { externalIds: [{ provider: PROVIDERS.musicbrainzRelease, externalId: album.releaseMbid }] }
      : {}),
    ...(album.known
      ? {}
      : {
          card: {
            title: album.title,
            ...(Number(album.releaseYear) > 0 ? { year: Number(album.releaseYear) } : {}),
            details: {
              genres: album.genres,
              ...(album.artist ? { creators: [album.artist] } : {}),
              ...(album.coverUrl ? { posterPath: album.coverUrl } : {}),
            },
          },
        }),
  }
  return [
    ...(album.artistMbid
      ? [{ key: artistKey(album.artistMbid), card: { title: album.artist ?? album.artistMbid } }]
      : []),
    albumNode,
  ]
}

/** A track's item: by its place on the album, or by its own title when the album lists no such track. */
function trackNode(
  album: Album,
  track: Pick<AlbumTrack, 'discNumber' | 'title' | 'recordingKey' | 'durationMs'> & { trackNumber: number | null },
): CatalogNode {
  const recording = track.recordingKey ? parseMusicBrainzMediaKey(track.recordingKey)?.mbid : undefined
  const externalIds: ExternalId[] = recording
    ? [{ provider: PROVIDERS.musicbrainzRecording, externalId: recording }]
    : []
  return {
    key: albumTrackKey(album.releaseGroupMbid, track.discNumber, track.trackNumber ?? track.title),
    ...(track.trackNumber !== null ? { indexNumber: track.trackNumber } : {}),
    parentIndexNumber: track.discNumber,
    externalIds,
    card: {
      title: track.title,
      ...(track.durationMs !== null ? { runtimeTicks: track.durationMs * TICKS_PER_MS } : {}),
      details: album.artist ? { creators: [album.artist] } : {},
    },
  }
}

/** The folder an album's files are archived under: `Music/Artist/Album (Year)`. */
async function albumArchiveFolder(deps: Deps, mediaKey: string): Promise<string | null> {
  try {
    const album = await albumOf(deps, mediaKey)
    // The catalog keeps the album it read, so the download's files are filed without reading it again.
    const [first] = album.tracks
    if (!album.known && first) {
      await deps.libraryCatalog
        .describe({ collection: 'music', ...albumPlacement(album, first) })
        .catch(() => undefined)
    }
    const name = album.releaseYear ? `${album.title} (${album.releaseYear})` : album.title
    return ['Music', album.artist ?? 'Unknown Artist', name].join('/')
  } catch {
    return null
  }
}

/** The MusicBrainz album a connector song's download is filed under, when the song is matched. */
async function musicTrackAlbumKey(
  deps: Deps,
  download: Pick<DownloadRecord, 'resourceKind' | 'resourceKey'>,
): Promise<string | null> {
  if (download.resourceKind !== 'music_track') return null
  const track = await deps.songsRepo.findByMediaKey(download.resourceKey)
  return track?.musicbrainz.status === 'matched' ? track.musicbrainz.albumKey : null
}

/** The album a download's file goes on, and for a connector song the recording it is. */
async function musicFileTarget(
  deps: Deps,
  mediaKey: string,
): Promise<{ albumKey: string; recordingKey: string | null } | null> {
  if (isAlbumKey(mediaKey)) return { albumKey: mediaKey, recordingKey: null }
  const track = await deps.songsRepo.findByMediaKey(mediaKey)
  if (track?.musicbrainz.status !== 'matched' || !track.musicbrainz.albumKey) return null
  return { albumKey: track.musicbrainz.albumKey, recordingKey: track.musicbrainz.recordingKey }
}

/**
 * The album a media key names. An album the catalog knows with its tracks is read from it, so the
 * files of one download do not each ask MusicBrainz again.
 */
async function albumOf(deps: Deps, mediaKey: string, read?: MusicAlbumDetails & { degraded: boolean }): Promise<Album> {
  const key = parseMusicBrainzMediaKey(mediaKey)
  const record = await deps.musicLibraryRepo.findAlbum(mediaKey)
  const known: Album | null = record
    ? {
        releaseGroupMbid: parseMusicBrainzMediaKey(record.albumKey)?.mbid ?? '',
        title: record.title,
        artist: record.artist,
        artistMbid: record.artistKey ? parseMusicBrainzArtistKey(record.artistKey) : null,
        releaseYear: record.releaseYear,
        coverUrl: record.coverUrl,
        genres: record.genres,
        tracks: record.tracks,
        releaseMbid: null,
        known: true,
      }
    : null
  if (known && known.tracks.length > 0) return known
  const details = read ?? (await readMusicAlbum(deps, mediaKey))
  if (details.degraded || !details.preferredRelease) {
    if (known) return known
    throw new ResourceUpstreamError('Complete album details are unavailable.')
  }
  return {
    releaseGroupMbid: details.releaseGroupMbid,
    title: details.title,
    artist: details.artist,
    artistMbid: details.artists.find((artist) => artist.id)?.id ?? null,
    releaseYear: details.releaseYear,
    coverUrl: completeAlbumCover(details) ?? null,
    genres: details.genres ?? [],
    tracks: details.media.flatMap((medium) =>
      medium.tracks.map(
        (track): AlbumTrack => ({
          discNumber: medium.position,
          trackNumber: track.position,
          title: track.title,
          recordingKey: track.recordingMediaKey ?? null,
          durationMs: track.lengthMs,
        }),
      ),
    ),
    releaseMbid: key?.resourceType === 'release' ? key.mbid : null,
    known: false,
  }
}
