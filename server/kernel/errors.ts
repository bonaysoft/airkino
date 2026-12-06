export class IdempotencyConflictError extends Error {}
export class ResourceNotFoundError extends Error {}
export class ResourceConflictError extends Error {}
export class ResourceUpstreamError extends Error {}
export class UpstreamNotFoundError extends ResourceUpstreamError {}
export class ResourceUnavailableError extends Error {}
export class DownloadManagementUnsupportedError extends ResourceConflictError {}
export class DownloadNotTerminalError extends ResourceConflictError {}

/** None of a download's files is media its storage keeps, such as a release of only samples. */
export class NoArchivableFilesError extends ResourceConflictError {
  constructor() {
    super('The download has no media files to archive.')
  }
}

/** The metadata service (AirMeta) refused a read because this client's budget is spent. */
export class MetadataBusyError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`The metadata service is busy; try again in ${retryAfterSeconds} s.`)
    this.name = 'MetadataBusyError'
  }
}

export class StaleWriteError extends Error {
  constructor() {
    super('The resource changed after it was read.')
    this.name = 'StaleWriteError'
  }
}
