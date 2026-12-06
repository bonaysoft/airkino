import { monthStart } from '@server/domain/request-quota'
import { ResourceNotFoundError } from '@server/kernel/errors'
import { changeMemberRole, type MemberRecord } from '@server/modules/identity'
import { imageUrl } from '@server/modules/library'
import { assertProFeature } from '@server/modules/platform'
import type { RequestPolicy } from '@shared/settings'
import {
  type MemberDetail,
  type MemberDevice,
  type MemberSummary,
  type MemberWatching,
  NO_WEEKLY_QUOTAS,
  type WeeklyQuotas,
} from '@shared/types'
import type { Deps } from './deps'

// Admin › Users shows each member beside their requests and what they are watching, so these
// views are composed here; the members themselves belong to the identity module.

const RECENT_REQUESTS = 6

const DEFAULT_REQUEST_POLICY: RequestPolicy = { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS } }

export interface MemberPatch {
  autoApprove?: boolean
  weeklyQuotas?: Partial<WeeklyQuotas>
  role?: 'admin' | 'user'
}

export async function listMembers(deps: Deps, now: number): Promise<MemberSummary[]> {
  const members = await deps.membersRepo.list()
  const [policies, requestCounts, watching] = await Promise.all([
    deps.userSettings.list('request_policy'),
    deps.requestsRepo.countMadeSinceByUser(monthStart(now)),
    Promise.all(members.map((member) => currentlyWatching(deps, member.id))),
  ])
  return members.map((member, index) =>
    summary(member, policies.get(member.id), requestCounts.get(member.id) ?? 0, watching[index] ?? null),
  )
}

export async function getMember(deps: Deps, userId: string, now: number): Promise<MemberDetail> {
  const member = await deps.membersRepo.get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  const since = monthStart(now)
  const [policy, made, watching, watched, recent, devices] = await Promise.all([
    deps.userSettings.get(userId, 'request_policy'),
    deps.requestsRepo.listMadeSince(userId, since),
    currentlyWatching(deps, userId),
    deps.membersRepo.countPlayedSince(userId, since),
    deps.requestsRepo.list({ requestedByUserId: userId, page: 1, pageSize: RECENT_REQUESTS }),
    deps.membersRepo.listDevices(userId),
  ])
  return {
    ...summary(member, policy, made.length, watching),
    monthWatched: watched,
    recentRequests: recent.items.map((item) => ({
      id: item.id,
      mediaKey: item.mediaKey,
      title: item.display.title,
      imageUrl: item.display.imageUrl,
    })),
    devices: devices.map(
      (device): MemberDevice => ({ ...device, lastSeenAt: new Date(device.lastSeenAt).toISOString() }),
    ),
  }
}

/** Changes a member's approval policy, weekly quotas or role. */
export async function updateMember(
  deps: Deps,
  actorId: string,
  userId: string,
  patch: MemberPatch,
  now: number,
): Promise<MemberDetail> {
  if (patch.role) await changeMemberRole(deps, actorId, userId, patch.role, now)
  else if (!(await deps.membersRepo.get(userId))) throw new ResourceNotFoundError('Member not found.')
  // Weekly quotas are Pro (ADR 0010): setting one needs Pro; lifting one (null) never does.
  if (patch.weeklyQuotas && Object.values(patch.weeklyQuotas).some((value) => value !== null && value !== undefined)) {
    await assertProFeature(deps, 'weeklyQuotas')
  }
  if (patch.autoApprove !== undefined || patch.weeklyQuotas) {
    await updateRequestPolicy(deps, userId, patch, now)
  }
  return getMember(deps, userId, now)
}

/** Changes whether a member's requests are approved without an administrator, or their weekly quotas. */
export async function updateRequestPolicy(
  deps: Pick<Deps, 'userSettings'>,
  userId: string,
  patch: Pick<MemberPatch, 'autoApprove' | 'weeklyQuotas'>,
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

function summary(
  member: MemberRecord,
  policy: RequestPolicy | null | undefined,
  monthRequests: number,
  watching: MemberWatching | null,
): MemberSummary {
  const admin = member.role === 'admin'
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    role: member.role,
    mustChangePassword: member.mustChangePassword,
    // Administrators' requests are always approved and never counted against a quota.
    autoApprove: admin || Boolean(policy?.autoApprove),
    weeklyQuotas: admin ? { ...NO_WEEKLY_QUOTAS } : { ...NO_WEEKLY_QUOTAS, ...policy?.weeklyQuotas },
    lastActiveAt: member.lastActiveAt === null ? null : new Date(member.lastActiveAt).toISOString(),
    watching,
    monthRequests,
  }
}

async function currentlyWatching(deps: Deps, userId: string): Promise<MemberWatching | null> {
  const [record] = await deps.playStateRepo.listInProgress(userId, 1)
  if (!record) return null
  return {
    kind: record.kind,
    tmdbId: record.tmdbId,
    title: record.title,
    seasonNumber: record.seasonNumber,
    episodeNumber: record.episodeNumber,
    // The list shows a 26×39 portrait poster.
    imageUrl: imageUrl(record.posterPath, 'w92'),
  }
}
