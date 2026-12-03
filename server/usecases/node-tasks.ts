import { downloadEpisodes, isStreamableNow, type TorrentFile } from '@server/domain/availability'
import {
  DOWNLOAD_TASK_GROUP_STATUSES,
  DOWNLOAD_TASK_GROUPS,
  type DownloadTaskGroup,
} from '@shared/download-task-groups'
import { parseTmdbMediaKey } from '@shared/media-key'
import type {
  AdminDownloadTask,
  AdminDownloadTaskDetails,
  AdminDownloadTaskPage,
  AdminDownloadTaskWatch,
} from '@shared/types'
import type { Deps } from './deps'
import { pausable } from './downloads'
import type { AdminDownloadFilter, DownloadRecord, DownloadStatus, OwnedDownloadRecord, RequestRecord } from './ports'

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
    watch: watchTarget(record, described.request, torrentFiles),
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
 * torrent holds of the requested season. Null when it cannot stream now or matches no title.
 */
function watchTarget(
  record: DownloadRecord,
  request: RequestRecord | null,
  files: TorrentFile[] | null,
): AdminDownloadTaskWatch | null {
  if (!isStreamableNow({ status: record.status, sourceType: record.spec.sourceType })) return null
  const mediaKey = request?.mediaKey ?? (record.resourceKind === 'release' ? record.resourceKey : null)
  const title = mediaKey ? parseTmdbMediaKey(mediaKey) : null
  if (!title) return null
  if (title.kind === 'movie') return { kind: 'movie', tmdbId: title.tmdbId }
  const seasonNumber = request?.seasonNumber
  if (seasonNumber == null) return null
  const held = downloadEpisodes(record.spec.title ?? null, files, seasonNumber)
  if (held.wholeSeason) return null
  const episodes = [...held.episodes].filter(([, fileIdx]) => fileIdx !== null).map(([episode]) => episode)
  if (episodes.length === 0) return null
  return { kind: 'episode', tmdbId: title.tmdbId, seasonNumber, episodeNumber: Math.min(...episodes) }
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
  const requestByDownload = new Map<string, RequestRecord>()
  for (const request of [...requests].sort((a, b) => a.createdAt - b.createdAt)) {
    if (request.downloadId && !requestByDownload.has(request.downloadId)) {
      requestByDownload.set(request.downloadId, request)
    }
  }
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
            indexer: request.release?.indexerId ? (indexerNames.get(request.release.indexerId) ?? null) : null,
            grade: request.release?.grade ?? null,
          }
        : null,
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
