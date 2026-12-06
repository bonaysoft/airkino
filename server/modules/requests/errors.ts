// What refuses a request or a change to one.
import { ResourceConflictError } from '@server/kernel/errors'
import type { RequestKind } from '@shared/types/common'

/** The item cannot be requested: unknown kind, or a series without a season (or a season on anything else). */
export class RequestItemInvalidError extends Error {}
/** The work already has a pending or approved request, whoever made it (ADR 0022). */
export class RequestAlreadyOpenError extends ResourceConflictError {
  constructor(
    message: string,
    /** The open request, which the member sees instead. */
    readonly openRequestId: string | null = null,
  ) {
    super(message)
  }
}
/** The request is not in a state that allows this change. */
export class RequestStateConflictError extends ResourceConflictError {}
/** Only an administrator may do this. */
export class RequestForbiddenError extends Error {}
/** The member has used up their weekly quota for this kind of request. */
export class RequestQuotaExceededError extends Error {
  constructor(
    readonly kind: RequestKind,
    readonly limit: number,
    readonly retryAt: number | null,
  ) {
    super(
      `You have used your ${limit} ${kind} request${limit === 1 ? '' : 's'} for this week.` +
        (retryAt ? ` You can make another from ${new Date(retryAt).toISOString()}.` : ''),
    )
  }
}
/** The release does not contain the season the request asks for. */
export class RequestSeasonMismatchError extends RequestStateConflictError {}
