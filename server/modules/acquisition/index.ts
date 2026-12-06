// The acquisition module (ADR 0024): what is searched for, where it is downloaded, and the
// downloads, their uploads and the hosted traffic they meter: indexers, music sources,
// downloaders and their nodes, with their use cases and routes. It tells the modules it does not
// use what became of a download by publishing `download.archived`, `download.completed` and
// `download.failed` (ADR 0025); the requests, which use it, check a request before they start a
// download for it and pass the member it is for.

export {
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
} from './domain/availability'
export { type NewDownloadInput, newDownloadRecord } from './domain/download'
export type { StreamFile, StreamLayout } from './domain/download-stream'
export { credentialsSecret, respondWithStream, streamError, viewer } from './http/download-streams'
export { createdDownload, downloadProblem, publicDownloadError } from './http/downloads'
export type { AcquisitionEnv } from './http/env'
export {
  downloaderRoutes,
  downloadRoutes,
  downloadStreamRoutes,
  downloadUploadRoutes,
  indexerRoutes,
  musicSourceRoutes,
  publicDownloaderSessionRoutes,
  publicLocalDownloadRoutes,
  publicMusicDownloadRoutes,
  streamPieceRoutes,
  torrentRoutes,
} from './http/routes'
export * from './ports'
export { claimHostedTask, requeueNodeDownloads } from './usecases/agent-dispatch'
export type { Deps as AcquisitionDeps } from './usecases/deps'
export {
  type ArchivedDownloadFile,
  downloadArchived,
  downloadArchivedOf,
  downloadCompleted,
  downloadFailed,
  downloadFailedOf,
} from './usecases/download-events'
export { resolveTorrentResourceRef } from './usecases/download-resource-ref'
export { rerouteQueuedDownloads } from './usecases/download-routing'
export {
  type DownloadStream,
  DownloadStreamError,
  listStreamableFiles,
  openDownloadStream,
  STREAM_READAHEAD_BYTES,
  type StreamTiming,
  startStreamingDownload,
} from './usecases/download-streams'
export {
  countedDownloadNodes,
  createDownloader,
  followLicense,
  ManagedDownloaderError,
  recordNodePresence,
} from './usecases/downloaders'
export {
  cancelDownload,
  cancelLongPausedDownloads,
  createDownload,
  type DownloadReconciliationMessage,
  forgetMember,
  forgetRequester,
  processDownloadReconciliation,
  recoverDownloadReconciliations,
  resumeDownload,
  suspendDownload,
} from './usecases/downloads'
export { meterHostedTraffic } from './usecases/hosted-usage'
export {
  countedIndexers,
  createIndexer,
  listIndexerActivity,
  probeEnabledIndexers,
  searchIndexersInPriority,
  updateIndexer,
} from './usecases/indexers'
export * from './usecases/kinds'
export { LocalDownloadUnavailableError } from './usecases/local-downloads'
export { MusicDownloadError, resolveMusicTrackDownload, startSourceSongDownload } from './usecases/music-downloads'
export {
  getMusicPlatform,
  musicPlatformCanDownload,
  musicPlatformConnectorDefinition,
} from './usecases/music-platforms'
export {
  openPublicMusicSession,
  refreshMusicSourceAvailability,
  saveSignedInMusicSource,
  toMusicSourceSummary,
} from './usecases/music-sources'
export { getNodeTask, listNodeTasks, type NodeTaskQuery } from './usecases/node-tasks'
export { startSongFromSources } from './usecases/song-sources'
export { refileUnfiledUploads } from './usecases/unfiled-uploads'
export type { VideoSearchPlan, VideoWanted } from './usecases/video-release-search'
