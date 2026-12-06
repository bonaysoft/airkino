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
import { parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from '../deps'
import { readMusicAlbum } from '../music-detail'
import { completeAlbumCover } from '../music-files'
import type { DownloadRecord } from '../ports'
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
      return { type: 'MusicAlbum', provider: 'musicbrainz-release', externalId: key.mbid }
    if (key?.resourceType === 'recording')
      return { type: 'Audio', provider: PROVIDERS.musicbrainzRecording, externalId: key.mbid }
    const artist = parseMusicBrainzArtistKey(mediaKey)
    return artist ? artistKey(artist) : null
  },
}

/**
 * The items a track of an album goes under, and the album's other tracks beside it; an album the
 * catalog already knows is not described again.
 */
function albumPlacement(
  album: Album,
  placed: Pick<AlbumTrack, 'discNumber' | 'title' | 'recordingKey' | 'durationMs'> & { trackNumber: number | null },
): Pick<FilePlacement, 'items' | 'siblings'> {
  const albumNode: CatalogNode = {
    key: albumKey(album.releaseGroupMbid),
    ...(album.releaseMbid ? { externalIds: [{ provider: 'musicbrainz-release', externalId: album.releaseMbid }] } : {}),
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
  const items: CatalogNode[] = [
    ...(album.artistMbid
      ? [{ key: artistKey(album.artistMbid), card: { title: album.artist ?? album.artistMbid } }]
      : []),
    albumNode,
    trackNode(album, placed),
  ]
  const siblings = album.known
    ? []
    : album.tracks
        .filter((track) => track.discNumber !== placed.discNumber || track.trackNumber !== placed.trackNumber)
        .map((track) => trackNode(album, track))
  return { items, siblings }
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
  const track = await deps.musicCollectionsRepo.getTrackByMediaKey(download.resourceKey)
  return track?.musicbrainz.status === 'matched' ? track.musicbrainz.albumKey : null
}

/** The album a download's file goes on, and for a connector song the recording it is. */
async function musicFileTarget(
  deps: Deps,
  mediaKey: string,
): Promise<{ albumKey: string; recordingKey: string | null } | null> {
  if (isAlbumKey(mediaKey)) return { albumKey: mediaKey, recordingKey: null }
  const track = await deps.musicCollectionsRepo.getTrackByMediaKey(mediaKey)
  if (track?.musicbrainz.status !== 'matched' || !track.musicbrainz.albumKey) return null
  return { albumKey: track.musicbrainz.albumKey, recordingKey: track.musicbrainz.recordingKey }
}

/**
 * The album a media key names. An album the catalog knows with its tracks is read from it, so the
 * files of one download do not each ask MusicBrainz again.
 */
async function albumOf(deps: Deps, mediaKey: string): Promise<Album> {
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
  const details = await readMusicAlbum(deps, mediaKey)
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
