import { ResourceConflictError } from '@server/kernel/errors'
import type { RequestKind } from '@shared/types/common'

export class RequestItemInvalidError extends Error {}
export class RequestAlreadyOpenError extends ResourceConflictError {
  constructor(
    message: string,
    readonly openRequestId: string | null = null,
  ) {
    super(message)
  }
}
export class RequestStateConflictError extends ResourceConflictError {}
export class RequestForbiddenError extends Error {}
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
export class RequestSeasonMismatchError extends RequestStateConflictError {}
