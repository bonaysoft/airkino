import { downloadEpisodes, isStreamableNow, type TorrentFile } from '@server/domain/availability'
import { readEpisode } from '@server/domain/media-file'
import { releaseGrade } from '@server/modules/requests'
import {
  DOWNLOAD_TASK_GROUP_STATUSES,
  DOWNLOAD_TASK_GROUPS,
  type DownloadTaskGroup,
} from '@shared/download-task-groups'
import { parseTmdbMediaKey } from '@shared/media-key'
import { releaseSeasons } from '@shared/release-season'
import type {
  AdminDownloadTask,
  AdminDownloadTaskDetails,
  AdminDownloadTaskPage,
  AdminDownloadTaskWatch,
  MediaSearchItem,
} from '@shared/types'
import type { Deps } from './deps'
import { pausable } from './downloads'
import type { AdminDownloadFilter, DownloadRecord, DownloadStatus, OwnedDownloadRecord, RequestRecord } from './ports'
import { listTitleSummaries, summaryValue } from './title-summaries'

/** Statuses during which a node holds the torrent and reports its layout. */
const LAYOUT_STATUSES: readonly DownloadStatus[] = DOWNLOAD_TASK_GROUP_STATUSES.active

export interface NodeTaskQuery extends AdminDownloadFilter {
  group?: DownloadTaskGroup
  page: number
  pageSize: number
}

/**
 * Every user's downloads for Admin › Downloads › Tasks, newest first, with who asked for each
 * and the request it fulfils, and how many each group holds under the same filters.
 */
export async function listNodeTasks(deps: Deps, query: NodeTaskQuery): Promise<AdminDownloadTaskPage> {
  const filter: AdminDownloadFilter = { downloaderId: query.downloaderId, requesterId: query.requesterId }
  const [page, byStatus] = await Promise.all([
    deps.downloadsRepo.listAll({
      ...filter,
      statuses: query.group ? DOWNLOAD_TASK_GROUP_STATUSES[query.group] : undefined,
      page: query.page,
      pageSize: query.pageSize,
    }),
    deps.downloadsRepo.countByStatus(filter),
  ])
  const counts = { all: 0, active: 0, queued: 0, completed: 0, failed: 0 }
  for (const group of DOWNLOAD_TASK_GROUPS) {
    counts[group] = DOWNLOAD_TASK_GROUP_STATUSES[group].reduce((sum, status) => sum + (byStatus[status] ?? 0), 0)
    counts.all += counts[group]
  }
  return {
    items: (await describeTasks(deps, page.items)).map(({ task }) => task),
    total: page.total,
    page: query.page,
    pageSize: query.pageSize,
    counts,
  }
}

/** One download with its torrent's pieces and files and where it is stored, or null when there is none. */
export async function getNodeTask(deps: Deps, id: string): Promise<AdminDownloadTaskDetails | null> {
  const record = await deps.downloadsRepo.findOwnedById(id)
  if (!record) return null
  const [described] = await describeTasks(deps, [record])
  if (!described) return null
  const storage = record.storageId ? await deps.storagesRepo?.get(record.storageId) : null
  const { torrentFiles, ...torrent } = await torrentContents(deps, record)
  return {
    ...described.task,
    storage: storage ? { id: storage.id, name: storage.name } : null,
    destination: record.resultTargetFolder ?? record.spec.targetFolder ?? null,
    ...torrent,
    watch: watchTarget(record, described.request, described.task.media, torrentFiles),
  }
}

async function torrentContents(
  deps: Deps,
  record: DownloadRecord,
): Promise<Pick<AdminDownloadTaskDetails, 'pieces' | 'files'> & { torrentFiles: TorrentFile[] | null }> {
  if (record.status === 'completed') {
    const uploads = (await deps.downloadUploadsRepo?.listByDownload(record.id)) ?? []
    return {
      pieces: null,
      files: uploads
        .filter((upload) => upload.status === 'completed')
        .sort((a, b) => (a.fileIdx ?? 0) - (b.fileIdx ?? 0))
        .map((upload) => ({ path: upload.fileName, sizeBytes: upload.totalBytes })),
      torrentFiles: null,
    }
  }
  const none = { pieces: null, files: [], torrentFiles: null }
  if (!LAYOUT_STATUSES.includes(record.status) || !deps.downloaderHub) return none
  const layout = await deps.downloaderHub.getStreamLayout(record.downloaderId, record.id).catch(() => null)
  if (!layout) return none
  return {
    pieces: { count: layout.pieceCount, length: layout.pieceLength },
    files: layout.files.map((file) => ({ path: file.path, sizeBytes: file.length })),
    torrentFiles: layout.files.map(({ fileIdx, path, length }) => ({ fileIdx, path, length })),
  }
}

/**
 * Where the web player plays a download while it runs: its film, or the first episode its
 * torrent holds of the requested season (or the season its release names). Null when it cannot
 * stream now or matches no title.
 */
function watchTarget(
  record: DownloadRecord,
  request: RequestRecord | null,
  media: AdminDownloadTask['media'],
  files: TorrentFile[] | null,
): AdminDownloadTaskWatch | null {
  if (!isStreamableNow({ status: record.status, sourceType: record.spec.sourceType })) return null
  const mediaKey = request?.mediaKey ?? (record.resourceKind === 'release' ? record.resourceKey : null)
  const title = mediaKey ? parseTmdbMediaKey(mediaKey) : null
  if (!title) return null
  if (title.kind === 'movie') return { kind: 'movie', tmdbId: title.tmdbId }
  const seasonNumber = media?.seasonNumber
  if (seasonNumber == null) return null
  const held = downloadEpisodes(record.spec.title ?? null, files, seasonNumber)
  if (held.wholeSeason) return null
  const episodes = [...held.episodes].filter(([, fileIdx]) => fileIdx !== null).map(([episode]) => episode)
  if (episodes.length === 0) return null
  return { kind: 'episode', tmdbId: title.tmdbId, seasonNumber, episodeNumber: Math.min(...episodes) }
}

type TitleSummary = Pick<MediaSearchItem, 'title' | 'releaseYear' | 'posterUrl'>

/**
 * The titles downloads with no request were started for (from Stremio, say), by media key, in the
 * instance's language. A title that cannot be read now is left out; the task shows its release name.
 */
async function startedTitles(deps: Deps, records: DownloadRecord[]): Promise<Map<string, TitleSummary>> {
  const refs = records.flatMap((record) => {
    const title = record.resourceKind === 'release' && parseTmdbMediaKey(record.resourceKey)
    return title ? [title] : []
  })
  const titles = new Map<string, TitleSummary>()
  const summaries = await listTitleSummaries(deps, refs, undefined).catch(() => new Map())
  for (const [key, result] of summaries) {
    const summary = summaryValue(result)
    if (summary) titles.set(key, summary)
  }
  return titles
}

function startedMedia(record: DownloadRecord, titles: Map<string, TitleSummary>): AdminDownloadTask['media'] {
  const summary = record.resourceKind === 'release' ? titles.get(record.resourceKey) : undefined
  if (!summary) return null
  const name = record.spec.title ?? record.resultName ?? ''
  const seasons = releaseSeasons(name)
  const tv = parseTmdbMediaKey(record.resourceKey)?.kind === 'tv'
  return {
    title: summary.title,
    year: summary.releaseYear,
    imageUrl: summary.posterUrl,
    seasonNumber: tv ? (readEpisode(name)?.seasonNumber ?? (seasons.length === 1 ? (seasons[0] ?? null) : null)) : null,
  }
}

async function describeTasks(
  deps: Deps,
  records: OwnedDownloadRecord[],
): Promise<Array<{ task: AdminDownloadTask; request: RequestRecord | null }>> {
  if (records.length === 0) return []
  const [requests, downloaders, indexers] = await Promise.all([
    deps.requestsRepo.listByDownloads(records.map((record) => record.id)),
    deps.downloadersRepo.list(),
    deps.indexersRepo.list(),
  ])
  const requestById = new Map(requests.map((request) => [request.id, request]))
  const requestByDownload = new Map<string, RequestRecord>()
  for (const record of records) {
    const request = record.requestId ? requestById.get(record.requestId) : undefined
    if (request) requestByDownload.set(record.id, request)
  }
  const titles = await startedTitles(
    deps,
    records.filter((record) => !requestByDownload.has(record.id)),
  )
  const downloaderNames = new Map(
    downloaders.map((downloader) => [downloader.id, downloader.description ?? downloader.node?.nodeName ?? null]),
  )
  const downloaderKinds = new Map(downloaders.map((downloader) => [downloader.id, downloader.kind]))
  const indexerNames = new Map(indexers.map((indexer) => [indexer.id, indexer.description ?? indexer.kind]))
  return records.map((record) => {
    const request = requestByDownload.get(record.id) ?? null
    const task: AdminDownloadTask = {
      id: record.id,
      status: record.status,
      stage: record.stage,
      name: record.spec.title ?? record.resultName ?? record.resourceKey,
      resourceKind: record.resourceKind,
      resourceKey: record.resourceKey,
      downloaderId: record.downloaderId,
      downloaderName: downloaderNames.get(record.downloaderId) ?? record.downloaderId,
      requester: request
        ? { id: request.requestedByUserId, name: request.requesterName }
        : { id: record.userId, name: record.ownerName },
      request: request
        ? {
            id: request.id,
            title: request.display.title,
            year: request.display.year,
            imageUrl: request.display.imageUrl,
            seasonNumber: request.seasonNumber,
            indexer: record.indexerId ? (indexerNames.get(record.indexerId) ?? null) : null,
            grade: record.spec.title ? releaseGrade(request.kind, record.spec.title) : null,
          }
        : null,
      media: request
        ? {
            title: request.display.title,
            year: request.display.year,
            imageUrl: request.display.imageUrl,
            seasonNumber: request.seasonNumber,
          }
        : startedMedia(record, titles),
      infoHash: record.infoHash,
      totalBytes: record.totalBytes,
      downloadedBytes: record.downloadedBytes,
      storageUploadedBytes: record.storageUploadedBytes,
      downloadBps: record.downloadBps,
      storageUploadBps: record.storageUploadBps,
      pausable: pausable(record, downloaderKinds.get(record.downloaderId)),
      error: record.error,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      completedAt: record.completedAt,
    }
    return { task, request }
  })
}
