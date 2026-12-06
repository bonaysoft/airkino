// The acquisition module (ADR 0024): what is searched for, where it is downloaded, and the
// downloads, their uploads and the hosted traffic they meter: indexers, music sources,
// downloaders and their nodes, with their use cases and routes. What the modules after it do when
// a download completes or fails, and the requests downloads fetch for, come in through the
// `downloadEvents` and `downloadRequests` ports, which `composition.ts` fills.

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
export type { AcquisitionEnv } from './http/env'
export {
  downloaderRoutes,
  downloadRoutes,
  downloadStreamRoutes,
  downloadUploadRoutes,
  indexerRoutes,
  instanceSettingsRoutes,
  musicSourceRoutes,
  nodeTaskRoutes,
  publicDownloaderSessionRoutes,
  publicLocalDownloadRoutes,
  publicMusicDownloadRoutes,
  streamPieceRoutes,
  torrentRoutes,
} from './http/routes'
export * from './ports'
export { claimHostedTask, requeueNodeDownloads } from './usecases/agent-dispatch'
export type { Deps as AcquisitionDeps } from './usecases/deps'
export { orderedDownloaders, rerouteQueuedDownloads } from './usecases/download-routing'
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
  createDownloader,
  hostedDownloads,
  ManagedDownloaderError,
  recordNodePresence,
} from './usecases/downloaders'
export {
  cancelDownload,
  cancelLongPausedDownloads,
  type DownloadReconciliationMessage,
  processDownloadReconciliation,
  recoverDownloadReconciliations,
  resumeDownload,
  suspendDownload,
} from './usecases/downloads'
export { meterHostedTraffic } from './usecases/hosted-usage'
export {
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
export { startSongFromSources } from './usecases/song-sources'
export type { VideoSearchPlan, VideoWanted } from './usecases/video-release-search'
