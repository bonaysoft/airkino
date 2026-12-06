// Availability: where a film, series, season or episode stands for one person,
// and who may play a download while it runs.
//
// The drive is the household's shared cinema, so what the media index holds is
// available to every member, and a download in flight is shown to everyone as the
// title arriving. Playing a download while it runs is narrower: its owner, an
// administrator, or the member whose request it fulfils.

import { readEpisode } from '@server/kernel/domain/media-file'
import { releaseSeasons } from '@shared/release-season'
import type { AvailabilityState, DownloadTaskStatus } from '@shared/types/acquisition'
import type { MediaFileQuality } from '@shared/types/library'
import type { RequestStatus } from '@shared/types/requests'
import { isVideoFile } from './download-stream'

/** Statuses of a download that is still bringing its title: not finished, failed or being canceled. */
export const IN_FLIGHT_DOWNLOAD_STATUSES: readonly DownloadTaskStatus[] = [
  'queued',
  'submitting',
  'submissionUnknown',
  'submitted',
  'running',
  'pausing',
  'paused',
  'resuming',
]

/** Statuses in which a torrent download's pieces can be streamed. */
export const STREAMING_DOWNLOAD_STATUSES: readonly DownloadTaskStatus[] = ['submitting', 'submitted', 'running']

const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = ['pending', 'approved']

/** The most advanced state the facts allow: files beat a download, which beats an open request. */
export function availabilityState(facts: {
  hasFiles: boolean
  downloading: boolean
  requestStatuses: readonly RequestStatus[]
}): AvailabilityState {
  if (facts.hasFiles) return 'available'
  if (facts.downloading) return 'downloading'
  if (facts.requestStatuses.some((status) => OPEN_REQUEST_STATUSES.includes(status))) return 'requested'
  return 'none'
}

export interface DownloadFacts {
  userId: string
  status: DownloadTaskStatus
  sourceType: string
}

/** Whether the download's file bytes can be read while it runs. */
export function isStreamableNow(download: Pick<DownloadFacts, 'status' | 'sourceType'>): boolean {
  return STREAMING_DOWNLOAD_STATUSES.includes(download.status) && download.sourceType !== 'http'
}

export interface Viewer {
  userId: string
  isAdmin: boolean
}

/**
 * Whether a viewer may open a download's files: they own it, they administer the
 * instance, or it fulfils a request of theirs (`requesterIds` are the users whose
 * requests the download fulfils).
 */
export function mayOpenDownload(
  viewer: Viewer,
  download: Pick<DownloadFacts, 'userId'>,
  requesterIds: readonly string[],
) {
  return viewer.isAdmin || download.userId === viewer.userId || requesterIds.includes(viewer.userId)
}

/** Downloaded share from 0 to 1, or null while the size is unknown. */
export function downloadProgress(downloadedBytes: number, totalBytes: number | null): number | null {
  if (!totalBytes || totalBytes <= 0) return null
  return Math.min(1, Math.max(0, downloadedBytes / totalBytes))
}

/**
 * Whether a download holds a season: the request it fulfils names the season, or
 * its release title does. A release that names no season says nothing, so it holds none.
 */
export function downloadHoldsSeason(
  download: { releaseTitle: string | null; requestSeasons: readonly (number | null)[] },
  season: number,
): boolean {
  if (download.requestSeasons.includes(season)) return true
  return download.releaseTitle !== null && releaseSeasons(download.releaseTitle).includes(season)
}

export interface TorrentFile {
  fileIdx: number
  path: string
  length: number
}

/**
 * The episodes of `season` a download holds. With the torrent's file list, each
 * episode maps to its video file; a release titled for one episode holds that
 * episode, its file not known yet; otherwise the whole season is taken as held.
 */
export function downloadEpisodes(
  releaseTitle: string | null,
  files: readonly TorrentFile[] | null,
  season: number,
): { wholeSeason: true } | { wholeSeason: false; episodes: Map<number, number | null> } {
  if (files) {
    const episodes = new Map<number, number | null>()
    const videos = files.filter((file) => file.length > 0 && isVideoFile(file.path) && !/\bsample\b/i.test(file.path))
    for (const file of videos) {
      const episode = readEpisode(file.path.split('/').pop() ?? file.path)
      if (episode?.seasonNumber !== season) continue
      const current = episodes.get(episode.episodeNumber)
      const largest = current == null ? undefined : videos.find((video) => video.fileIdx === current)
      if (!largest || file.length > largest.length) episodes.set(episode.episodeNumber, file.fileIdx)
    }
    if (episodes.size > 0) return { wholeSeason: false, episodes }
  }
  const named = releaseTitle ? readEpisode(releaseTitle) : null
  if (named?.seasonNumber === season) {
    const fileIdx = files ? singleVideo(files) : null
    return { wholeSeason: false, episodes: new Map([[named.episodeNumber, fileIdx]]) }
  }
  return { wholeSeason: true }
}

function singleVideo(files: readonly TorrentFile[]): number | null {
  const videos = files.filter((file) => file.length > 0 && isVideoFile(file.path))
  return videos.length === 1 ? (videos[0] as TorrentFile).fileIdx : null
}

const RESOLUTION_RANK = ['2160p', '1080p', '720p', '480p', '360p']

/** Orders files best first: higher resolution, then larger. */
export function compareFileQuality(
  a: { quality: MediaFileQuality; sizeBytes: number },
  b: { quality: MediaFileQuality; sizeBytes: number },
): number {
  const rank = (quality: MediaFileQuality) => {
    const index = RESOLUTION_RANK.indexOf(quality.resolution)
    return index === -1 ? RESOLUTION_RANK.length : index
  }
  return rank(a.quality) - rank(b.quality) || b.sizeBytes - a.sizeBytes
}
