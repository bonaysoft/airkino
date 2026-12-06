// A download an administrator starts for a request (ADR 0025): the requests check the request
// first, then start the download through acquisition with the member it is for. Acquisition keeps
// the request's id as a reference it does not follow.
import type { Env } from '@server/env'
import {
  createDownload,
  type DownloadActor,
  type DownloadRecord,
  RequestRefusedDownloadError,
  resolveTorrentResourceRef,
} from '@server/modules/acquisition'
import { RequestForbiddenError, RequestSeasonMismatchError, RequestStateConflictError } from '../errors'
import type { Deps } from './deps'
import { assertRequestFulfillable } from './requests'

export interface RequestDownloadInput {
  resourceRef: string
  downloaderId: string
  storageId?: string
  requestId: string
}

/**
 * Starts a download of a release for an approved request, refusing one the request does not allow
 * (RequestRefusedDownloadError). The same idempotency key returns the download it started, even
 * after the request completed.
 */
export async function startDownloadForRequest(
  deps: Deps,
  env: Env,
  actor: DownloadActor,
  idempotencyKey: string,
  input: RequestDownloadInput,
): Promise<DownloadRecord> {
  let forUserId: string | undefined
  if (!(await deps.downloadsRepo.findByIdempotency(actor.userId, idempotencyKey))) {
    // A reference that is not a release's is refused by acquisition, as any download's is.
    const release = input.resourceRef.startsWith('torrent-ref:')
      ? await resolveTorrentResourceRef(env.downloadResourceRefSecret, actor.userId, input.resourceRef)
      : null
    if (release) {
      try {
        forUserId = (await assertRequestFulfillable(deps, actor, input.requestId, release)).requestedByUserId
      } catch (error) {
        throw refusal(error)
      }
    }
  }
  return createDownload(deps, env, actor, idempotencyKey, { ...input, forUserId })
}

/** A request's refusal as a download's route words it; anything else as it is. */
function refusal(error: unknown): unknown {
  if (error instanceof RequestForbiddenError) return new RequestRefusedDownloadError('forbidden', error.message)
  if (error instanceof RequestSeasonMismatchError) {
    return new RequestRefusedDownloadError('season-mismatch', error.message)
  }
  if (error instanceof RequestStateConflictError)
    return new RequestRefusedDownloadError('not-fulfillable', error.message)
  return error
}
