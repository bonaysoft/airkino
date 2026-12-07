import { ResourceUpstreamError } from '@server/kernel/errors'
import { buildMusicBrainzMediaKey, parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { MusicAlbumDetails, MusicRecordingDetails } from '@shared/types/metadata'
import { albumKey, albumTrackKey, artistKey, type ExternalId, PROVIDERS } from '../../domain/item-keys'
import { type AlbumTrack, audioFormat, isAudioFile, placeAudioFile, readAudioResolution } from '../../domain/music-file'
import type { CatalogNode, FilePlacement } from '../../ports'
import type { LibraryKind, LibraryKindDeps, LibraryKindReads } from './kind'

type Deps = LibraryKindDeps

const TICKS_PER_MS = 10_000

export interface CatalogAlbum {
  releaseGroupMbid: string
  title: string
  artist: string | null
  artistMbid: string | null
  releaseYear: string | null
  coverUrl: string | null
  genres: string[]
  tracks: AlbumTrack[]
  releaseMbid: string | null
  known: boolean
}

export interface MusicLibraryKind extends LibraryKind {
  album(deps: Deps, mediaKey: string, read?: MusicAlbumDetails & { degraded: boolean }): Promise<CatalogAlbum>
  describeAlbum(deps: Deps, album: CatalogAlbum): Promise<string>
  describeTrackOn(deps: Deps, albumKey: string, recordingKey: string): Promise<string | null>
  recording(deps: Deps, recordingKey: string): Promise<MusicRecordingDetails>
}

export function isAlbumKey(mediaKey: string): boolean {
  const key = parseMusicBrainzMediaKey(mediaKey)
  return key?.resourceType === 'release-group' || key?.resourceType === 'release'
}

export function completeAlbumCover(album: MusicAlbumDetails & { degraded: boolean }): string | null | undefined {
  if (album.degraded || !album.preferredRelease) return undefined
  return album.coverArt.frontUrl ?? album.coverArt.frontThumbnailUrl
}

export function createMusicLibraryKind(
  reads: Pick<LibraryKindReads, 'musicAlbum' | 'musicRecording'>,
): MusicLibraryKind {
  const albumOf = (deps: Deps, mediaKey: string, read?: MusicAlbumDetails & { degraded: boolean }) =>
    readAlbum(deps, reads, mediaKey, read)
  const songItem = async (deps: Deps, recordingKey: string, read?: MusicRecordingDetails): Promise<string> => {
    const song = read ?? (await reads.musicRecording(deps, recordingKey))
    return describeSong(deps, recordingKey, song, (key) => albumOf(deps, key))
  }

  return {
    id: 'music',

    owns({ mediaKey, category }) {
      return isAlbumKey(mediaKey) || category === 'airkino:music'
    },

    async locate(deps, source) {
      if (source.from !== 'download') return null
      const { file } = source
      if (!this.owns(file) || !isAudioFile(file.fileName, file.contentType)) return null
      const target = await musicFileTarget(deps, file.mediaKey)
      if (!target) return null
      const album = await albumOf(deps, target.albumKey)
      const listed = target.recordingKey
        ? album.tracks.find((track) => track.recordingKey === target.recordingKey)
        : null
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
      return this.describeAlbum(deps, await albumOf(deps, mediaKey, options?.read?.album))
    },

    async refresh() {},

    album: albumOf,

    async describeAlbum(deps, album) {
      const [first] = album.tracks
      const placement = first ? albumPlacement(album, first) : { items: albumNodes(album) }
      const ids = await deps.libraryCatalog.describe({ collection: 'music', ...placement })
      return ids[albumNodes(album).length - 1] as string
    },

    async describeTrackOn(deps, albumKey, recordingKey) {
      const album = await albumOf(deps, albumKey)
      const track = album.tracks.find((candidate) => candidate.recordingKey === recordingKey)
      if (!track) return null
      return (await deps.libraryCatalog.describe({ collection: 'music', ...albumPlacement(album, track) })).at(
        -1,
      ) as string
    },

    recording(deps, recordingKey) {
      return reads.musicRecording(deps, recordingKey)
    },
  }
}

async function describeSong(
  deps: Deps,
  recordingKey: string,
  song: MusicRecordingDetails,
  albumOf: (mediaKey: string) => Promise<CatalogAlbum>,
): Promise<string> {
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
  const album = await albumOf(buildMusicBrainzMediaKey('release-group', song.album.releaseGroupMbid))
  const listed = album.tracks.find((track) => track.recordingKey === recordingKey)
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

function albumPlacement(
  album: CatalogAlbum,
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

function albumNodes(album: CatalogAlbum): CatalogNode[] {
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

function trackNode(
  album: CatalogAlbum,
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

async function musicFileTarget(
  deps: Deps,
  mediaKey: string,
): Promise<{ albumKey: string; recordingKey: string | null } | null> {
  if (isAlbumKey(mediaKey)) return { albumKey: mediaKey, recordingKey: null }
  const track = await deps.songsRepo.findByMediaKey(mediaKey)
  if (track?.musicbrainz.status !== 'matched' || !track.musicbrainz.albumKey) return null
  return { albumKey: track.musicbrainz.albumKey, recordingKey: track.musicbrainz.recordingKey }
}

async function readAlbum(
  deps: Deps,
  reads: Pick<LibraryKindReads, 'musicAlbum'>,
  mediaKey: string,
  read?: MusicAlbumDetails & { degraded: boolean },
): Promise<CatalogAlbum> {
  const key = parseMusicBrainzMediaKey(mediaKey)
  const record = await deps.musicLibraryRepo.findAlbum(mediaKey)
  const known: CatalogAlbum | null = record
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
  const details = read ?? (await reads.musicAlbum(deps, mediaKey))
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
