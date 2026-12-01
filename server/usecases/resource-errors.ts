export class IdempotencyConflictError extends Error {}
export class ResourceNotFoundError extends Error {}
export class ResourceConflictError extends Error {}
export class ResourceUpstreamError extends Error {}
export class ResourceUnavailableError extends Error {}
export class DownloadManagementUnsupportedError extends ResourceConflictError {}
export class DownloadNotTerminalError extends ResourceConflictError {}

/** None of a download's files is media its storage keeps, such as a release of only samples. */
export class NoArchivableFilesError extends ResourceConflictError {
  constructor() {
    super('The download has no media files to archive.')
  }
}
