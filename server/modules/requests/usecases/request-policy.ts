import { assertProFeature } from '@server/modules/platform'
import type { RequestPolicy } from '@shared/settings'
import { NO_WEEKLY_QUOTAS, type WeeklyQuotas } from '@shared/types/requests'
import type { Deps } from './deps'

const DEFAULT_REQUEST_POLICY: RequestPolicy = { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS } }

/** A change to a member's request policy: whether their requests are approved, and their weekly quotas. */
export interface RequestPolicyPatch {
  autoApprove?: boolean
  weeklyQuotas?: Partial<WeeklyQuotas>
}

/**
 * Changes a member's request policy as an administrator. Weekly quotas are Pro (ADR 0010):
 * setting one needs Pro; lifting one (null) never does.
 */
export async function changeRequestPolicy(
  deps: Pick<Deps, 'siteSettings' | 'userSettings'>,
  userId: string,
  patch: RequestPolicyPatch,
  now: number,
): Promise<RequestPolicy> {
  if (patch.weeklyQuotas && Object.values(patch.weeklyQuotas).some((value) => value !== null && value !== undefined)) {
    await assertProFeature(deps, 'weeklyQuotas')
  }
  return updateRequestPolicy(deps, userId, patch, now)
}

/** Changes whether a member's requests are approved without an administrator, or their weekly quotas. */
export async function updateRequestPolicy(
  deps: Pick<Deps, 'userSettings'>,
  userId: string,
  patch: RequestPolicyPatch,
  now: number,
): Promise<RequestPolicy> {
  const current = (await deps.userSettings.get(userId, 'request_policy')) ?? DEFAULT_REQUEST_POLICY
  const next = {
    autoApprove: patch.autoApprove ?? current.autoApprove,
    weeklyQuotas: { ...current.weeklyQuotas, ...patch.weeklyQuotas },
  }
  await deps.userSettings.set(userId, 'request_policy', next, now)
  return next
}
