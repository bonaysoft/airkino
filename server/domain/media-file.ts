import { parseTmdbMediaKey } from '@shared/media-key'
import { analyzeIndexerRelease } from '@shared/release-analysis'
import { releaseSeasons } from '@shared/release-season'
import type { MediaFileMediaType, MediaFileQuality, StorageScanFileMatch } from '@shared/types'

const VIDEO_EXTENSIONS = new Set(['mkv', 'mp4', 'm4v', 'avi', 'mov', 'ts', 'm2ts', 'wmv', 'flv', 'webm', 'iso'])

/** A file the downloader archived to a storage, with the download it came from. */
export interface ArchivedFile {
  downloadId: string
  /** The download's media key, such as `tmdb:movie:550` or `tmdb:tv:1399`. */
  mediaKey: string
  /** The title of the release that was downloaded. */
  releaseTitle: string | null
  infoHash: string | null
  storageId: string
  objectKey: string
  fileName: string
  contentType: string | null
  sizeBytes: number
  /** The file's index in its torrent, when the downloader reported it. */
  fileIdx: number | null
  /** The download's category, such as `airkino:audiobook`, which says what a book request asked for. */
  category?: string | null
}

/** Where an archived file belongs in the media index, before its IMDb id is known. */
export interface MediaFilePlacement {
  tmdbId: number
  mediaType: MediaFileMediaType
  seasonNumber: number | null
  episodeNumber: number | null
  quality: MediaFileQuality
}

/**
 * Places an archived film or episode file in the media index. Returns null for a file
 * that is not a video or a download that is not for a TMDB film or series.
 */
export function placeArchivedFile(file: ArchivedFile): MediaFilePlacement | null {
  const media = parseTmdbMediaKey(file.mediaKey)
  if (!media || !isVideoFile(file.fileName, file.contentType)) return null
  const quality = readQuality(file.releaseTitle, file.fileName)
  if (media.kind === 'movie') {
    return { tmdbId: media.tmdbId, mediaType: 'movie', seasonNumber: null, episodeNumber: null, quality }
  }
  const episode = readEpisode(file.fileName)
  return {
    tmdbId: media.tmdbId,
    mediaType: 'series',
    seasonNumber: episode?.seasonNumber ?? onlySeason(file.fileName) ?? onlySeason(file.releaseTitle ?? ''),
    episodeNumber: episode?.episodeNumber ?? null,
    quality,
  }
}

/** Places a stored file an administrator matched to a TMDB title by hand (G19). */
export function placeMatchedFile(fileName: string, match: StorageScanFileMatch): MediaFilePlacement {
  const quality = readQuality(null, fileName)
  if (match.kind === 'movie') {
    return { tmdbId: match.tmdbId, mediaType: 'movie', seasonNumber: null, episodeNumber: null, quality }
  }
  return {
    tmdbId: match.tmdbId,
    mediaType: 'series',
    seasonNumber: match.seasonNumber,
    episodeNumber: match.episodeNumber,
    quality,
  }
}

function isVideoFile(fileName: string, contentType: string | null): boolean {
  if (contentType?.startsWith('video/')) return true
  const extension = fileName.split('.').pop()?.toLowerCase()
  return extension !== undefined && VIDEO_EXTENSIONS.has(extension)
}

/** The season and episode a file name names, as `S01E02`, `S01 E02` or `1x02`. */
export function readEpisode(fileName: string): { seasonNumber: number; episodeNumber: number } | null {
  const text = fileName.replace(/[._]/g, ' ')
  const match =
    text.match(/(?<![a-z0-9])s(\d{1,2})[\s-]*e(\d{1,4})(?!\d)/i) ??
    text.match(/(?<![a-z0-9])(\d{1,2})x(\d{1,3})(?!\d)/i)
  if (!match) return null
  return { seasonNumber: Number(match[1]), episodeNumber: Number(match[2]) }
}

/**
 * The absolute episode number an anime release's file name gives without a season, as in
 * `[Group] Title - 1100 [1080p].mkv`, `Title - 07v2.mkv`, `Title EP12.mkv` or `Title 第12话.mkv`.
 */
export function readAbsoluteEpisode(fileName: string): number | null {
  const name = fileName.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ')
  const match =
    name.match(/\s-\s(\d{1,4})(?:v\d)?(?=$|[\s[(])/) ??
    name.match(/(?<![a-z0-9])ep?(\d{1,4})(?:v\d)?(?![a-z0-9])/i) ??
    name.match(/第(\d{1,4})[话話集]/)
  const number = match ? Number(match[1]) : 0
  return number > 0 ? number : null
}

function onlySeason(title: string): number | null {
  const seasons = releaseSeasons(title)
  return seasons.length === 1 ? seasons[0] : null
}

function readQuality(releaseTitle: string | null, fileName: string): MediaFileQuality {
  const analysis = analyzeIndexerRelease({
    title: releaseTitle ?? '',
    fileName,
    categories: [],
    indexerFlags: [],
    seeders: null,
    publishDate: null,
    size: null,
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
  })
  return { resolution: analysis.resolution.id, source: analysis.source.id }
}
