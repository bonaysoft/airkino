// The requests' side of the acquisition module's ports (ADR 0024). Acquisition comes before
// requests, so it never imports them: it asks `downloadRequests` about the requests downloads
// fetch for and tells `downloadEvents` what became of a download, and `composition.ts` wires both
// to the requests' use cases here (and a file a download archived to the library's filing).
import { type DownloadEvents, type DownloadRequests, RequestRefusedDownloadError } from '@server/modules/acquisition'
import { fileCompletedUpload } from '@server/modules/library'
import { RequestForbiddenError, RequestSeasonMismatchError, RequestStateConflictError } from '../errors'
import { releaseGrade } from '../items'
import type { Deps } from './deps'
import { notifyDownloadFailed } from './notifications'
import { settleRequestForDownload } from './request-fulfilment'
import { assertRequestFulfillable } from './requests'

/** `deps` is read when a port is used, so the ports can be part of the deps they read. */
export function downloadRequestsOf(deps: () => Deps): DownloadRequests {
  return {
    async assertFulfillable(actor, requestId, release) {
      try {
        await assertRequestFulfillable(deps(), actor, requestId, release)
      } catch (error) {
        throw refusal(error)
      }
    },
    listByDownloads: (downloadIds) => deps().requestsRepo.listByDownloads(downloadIds),
    releaseGrade,
  }
}

/** `deps` is read when an event happens, so the events can be part of the deps they read. */
export function downloadEventsOf(deps: () => Deps): DownloadEvents {
  return {
    completed: (download) => settleRequestForDownload(deps(), download),
    failed: (download) => notifyDownloadFailed(deps(), download),
    archived: (file, credentialsSecret) => fileCompletedUpload(deps(), credentialsSecret, file),
  }
}

/** A request's refusal as the acquisition module words it; anything else as it is. */
function refusal(error: unknown): unknown {
  if (error instanceof RequestForbiddenError) return new RequestRefusedDownloadError('forbidden', error.message)
  if (error instanceof RequestSeasonMismatchError) {
    return new RequestRefusedDownloadError('season-mismatch', error.message)
  }
  if (error instanceof RequestStateConflictError)
    return new RequestRefusedDownloadError('not-fulfillable', error.message)
  return error
}
