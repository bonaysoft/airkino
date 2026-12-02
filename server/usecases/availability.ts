// What a member can watch: for films, series, seasons and episodes, whether the
// instance's drive holds them, a download is bringing them, or the member asked
// for them, and what they can play now. Rules live in domain/availability.ts.

import {
  availabilityState,
  compareFileQuality,
  downloadEpisodes,
  downloadHoldsSeason,
  downloadProgress,
  IN_FLIGHT_DOWNLOAD_STATUSES,
  isStreamableNow,
  mayOpenDownload,
  type TorrentFile,
  type Viewer,
} from '@server/domain/availability'
import { buildTmdbMediaKey, parseTmdbMediaKey } from '@shared/media-key'
import type {
  AvailabilityDownload,
  AvailabilityRequest,
  EpisodeAvailability,
  EpisodeDownload,
  PlayableFile,
  SeasonAvailability,
  TitleAvailability,
} from '@shared/types'
import type { Deps } from './deps'
import type { DownloadRecord, MediaFileRecord, RequestRecord } from './ports'

/** The most titles one availability lookup answers. */
export const MAX_AVAILABILITY_TITLES = 50

/** The URLs the answers point players at; the http layer owns them. */
export interface AvailabilityLinks {
  mediaFileStream(fileId: string): string
  downloadFiles(downloadId: string): string
  downloadFileStream(downloadId: string, fileIdx: number): string
}

export class AvailabilityKeyError extends Error {
  constructor(mediaKey: string) {
    super(`"${mediaKey}" is not a TMDB film or series key such as tmdb:movie:550 or tmdb:tv:1399.`)
    this.name = 'AvailabilityKeyError'
  }
}

/** Availability of films and series by media key, in the order asked, each key once. */
export async function getTitleAvailability(
  deps: Deps,
  viewer: Viewer,
  mediaKeys: readonly string[],
  links: AvailabilityLinks,
): Promise<TitleAvailability[]> {
  const titles = [...new Set(mediaKeys)].map((mediaKey) => {
    const parsed = parseTmdbMediaKey(mediaKey)
    if (!parsed) throw new AvailabilityKeyError(mediaKey)
    return { mediaKey, ...parsed }
  })
  const movieIds = titles.filter((title) => title.kind === 'movie').map((title) => title.tmdbId)
  const seriesIds = titles.filter((title) => title.kind === 'tv').map((title) => title.tmdbId)
  const keys = titles.map((title) => title.mediaKey)
  const [movieFiles, seasonCounts, downloads, requests] = await Promise.all([
    deps.mediaFilesRepo.listByTitles('movie', movieIds),
    deps.mediaFilesRepo.countSeriesEpisodes(seriesIds),
    deps.downloadsRepo.listForMedia(keys, IN_FLIGHT_DOWNLOAD_STATUSES),
    deps.requestsRepo.listForRequester(viewer.userId, keys),
  ])
  const fulfilled = await deps.requestsRepo.listByDownloads(downloads.map((download) => download.id))

  return titles.map((title): TitleAvailability => {
    const files =
      title.kind === 'movie' ? movieFiles.filter((file) => file.tmdbId === title.tmdbId).sort(compareFileQuality) : []
    const seasons =
      title.kind === 'tv'
        ? seasonCounts
            .filter((count) => count.tmdbId === title.tmdbId)
            .map(({ seasonNumber, episodeCount }) => ({ seasonNumber, episodeCount }))
        : []
    const titleDownloads = downloads.filter((download) => download.resourceKey === title.mediaKey)
    const titleRequests = latestPerItem(requests.filter((request) => request.mediaKey === title.mediaKey))
    return {
      mediaKey: title.mediaKey,
      kind: title.kind,
      state: availabilityState({
        hasFiles: files.length > 0 || seasons.length > 0,
        downloading: titleDownloads.length > 0,
        requestStatuses: titleRequests.map((request) => request.status),
      }),
      files: files.map((file) => playableFile(file, links)),
      seasons,
      downloads: titleDownloads.map((download) =>
        availabilityDownload(download, viewer, requestersOf(fulfilled, download.id), links),
      ),
      requests: titleRequests.map(availabilityRequest),
    }
  })
}

/**
 * One season of a series, episode by episode. An in-flight download that holds the
 * season places its episodes from the torrent's file list when the downloader has
 * reported it; until then a season pack counts for every episode.
 */
export async function getSeasonAvailability(
  deps: Deps,
  viewer: Viewer,
  input: { tmdbId: number; seasonNumber: number },
  links: AvailabilityLinks,
): Promise<SeasonAvailability> {
  const { seasonNumber } = input
  const mediaKey = buildTmdbMediaKey('tv', input.tmdbId)
  const [files, downloads, requests] = await Promise.all([
    deps.mediaFilesRepo.listByTitles('series', [input.tmdbId], seasonNumber),
    deps.downloadsRepo.listForMedia([mediaKey], IN_FLIGHT_DOWNLOAD_STATUSES),
    deps.requestsRepo.listForRequester(viewer.userId, [mediaKey]),
  ])
  const fulfilled = await deps.requestsRepo.listByDownloads(downloads.map((download) => download.id))
  const holding = downloads.filter((download) =>
    downloadHoldsSeason(
      {
        releaseTitle: download.spec.title ?? null,
        requestSeasons: fulfilled
          .filter((request) => request.downloadId === download.id)
          .map((request) => request.seasonNumber),
      },
      seasonNumber,
    ),
  )
  const request = requests.find((candidate) => candidate.seasonNumber === seasonNumber) ?? null
  const requestStatuses = request ? [request.status] : []

  const episodeFiles = new Map<number, MediaFileRecord[]>()
  for (const file of files) {
    if (file.episodeNumber === null) continue
    episodeFiles.set(file.episodeNumber, [...(episodeFiles.get(file.episodeNumber) ?? []), file])
  }
  const episodeDownloads = new Map<number, EpisodeDownload>()
  let wholeSeason = false
  for (const download of holding) {
    const playable = isPlayable(download, viewer, requestersOf(fulfilled, download.id))
    const held = downloadEpisodes(download.spec.title ?? null, await torrentFiles(deps, download), seasonNumber)
    if (held.wholeSeason) {
      wholeSeason = true
      continue
    }
    for (const [episodeNumber, fileIdx] of held.episodes) {
      const current = episodeDownloads.get(episodeNumber)
      // Prefer a download the viewer can play, then one whose file is known.
      if (current && (current.playable || !playable) && (current.fileIdx !== null || fileIdx === null)) continue
      episodeDownloads.set(episodeNumber, {
        downloadId: download.id,
        fileIdx,
        playable,
        links: playable && fileIdx !== null ? { stream: links.downloadFileStream(download.id, fileIdx) } : null,
      })
    }
  }

  const episodeNumbers = [...new Set([...episodeFiles.keys(), ...episodeDownloads.keys()])].sort((a, b) => a - b)
  const episodes = episodeNumbers.map((episodeNumber): EpisodeAvailability => {
    const filesOfEpisode = (episodeFiles.get(episodeNumber) ?? []).sort(compareFileQuality)
    const download = episodeDownloads.get(episodeNumber) ?? null
    return {
      episodeNumber,
      state: availabilityState({
        hasFiles: filesOfEpisode.length > 0,
        downloading: download !== null || wholeSeason,
        requestStatuses,
      }),
      files: filesOfEpisode.map((file) => playableFile(file, links)),
      download,
    }
  })

  return {
    mediaKey,
    seasonNumber,
    state: availabilityState({ hasFiles: files.length > 0, downloading: holding.length > 0, requestStatuses }),
    episodes,
    otherEpisodes: availabilityState({ hasFiles: false, downloading: wholeSeason, requestStatuses }),
    unplacedFiles: files
      .filter((file) => file.episodeNumber === null)
      .sort(compareFileQuality)
      .map((file) => playableFile(file, links)),
    downloads: holding.map((download) =>
      availabilityDownload(download, viewer, requestersOf(fulfilled, download.id), links),
    ),
    request: request ? availabilityRequest(request) : null,
  }
}

/** The torrent's files once the downloader has reported them; null when unknown or unreachable. */
async function torrentFiles(deps: Deps, download: DownloadRecord): Promise<TorrentFile[] | null> {
  if (!deps.downloaderHub || !isStreamableNow({ status: download.status, sourceType: download.spec.sourceType })) {
    return null
  }
  try {
    const layout = await deps.downloaderHub.getStreamLayout(download.downloaderId, download.id)
    return layout?.files.map(({ fileIdx, path, length }) => ({ fileIdx, path, length })) ?? null
  } catch (error) {
    // Availability degrades to "the whole season" rather than failing the page.
    console.warn(
      JSON.stringify({
        event: 'availability.layout_failed',
        downloadId: download.id,
        message: error instanceof Error ? error.message : String(error),
      }),
    )
    return null
  }
}

/** The newest request per item: per season for a series. */
function latestPerItem(requests: readonly RequestRecord[]): RequestRecord[] {
  const seen = new Set<number | null>()
  return requests.filter((request) => {
    if (seen.has(request.seasonNumber)) return false
    seen.add(request.seasonNumber)
    return true
  })
}

function requestersOf(requests: readonly RequestRecord[], downloadId: string): string[] {
  return requests.filter((request) => request.downloadId === downloadId).map((request) => request.requestedByUserId)
}

function isPlayable(download: DownloadRecord, viewer: Viewer, requesterIds: readonly string[]): boolean {
  return (
    isStreamableNow({ status: download.status, sourceType: download.spec.sourceType }) &&
    mayOpenDownload(viewer, download, requesterIds)
  )
}

function availabilityDownload(
  download: DownloadRecord,
  viewer: Viewer,
  requesterIds: readonly string[],
  links: AvailabilityLinks,
): AvailabilityDownload {
  const playable = isPlayable(download, viewer, requesterIds)
  return {
    id: download.id,
    status: download.status,
    stage: download.stage,
    downloadedBytes: download.downloadedBytes,
    totalBytes: download.totalBytes,
    progress: downloadProgress(download.downloadedBytes, download.totalBytes),
    playable,
    links: playable ? { files: links.downloadFiles(download.id) } : null,
  }
}

function availabilityRequest(request: RequestRecord): AvailabilityRequest {
  return {
    id: request.id,
    status: request.status,
    seasonNumber: request.seasonNumber,
    rejectionReason: request.rejectionReason,
  }
}

function playableFile(file: MediaFileRecord, links: AvailabilityLinks): PlayableFile {
  return {
    id: file.id,
    fileName: file.fileName,
    sizeBytes: file.sizeBytes,
    quality: file.quality,
    seasonNumber: file.seasonNumber,
    episodeNumber: file.episodeNumber,
    links: { stream: links.mediaFileStream(file.id) },
  }
}
