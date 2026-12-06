import { ResourceNotFoundError } from '@server/kernel/errors'
import { changeMemberRole, type MemberRecord } from '@server/modules/identity'
import { imageUrl } from '@server/modules/library'
import { changeRequestPolicy, monthStart, type RequestPolicyPatch } from '@server/modules/requests'
import type { RequestPolicy } from '@shared/settings'
import { NO_WEEKLY_QUOTAS } from '@shared/types/requests'
import type { MemberDetail, MemberDevice, MemberSummary, MemberWatching } from '@shared/types/views'
import type { Deps } from './deps'

// Admin › Users shows each member (identity) beside their request policy and requests (requests)
// and what they are watching (shelf), so the page is composed here. A change goes to the module
// that owns it: the role to identity, the request policy to requests.

const RECENT_REQUESTS = 6

export interface MemberPatch extends RequestPolicyPatch {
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
    deps.playStateRepo.countPlayedSince(userId, since),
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

/** Changes a member's role (identity), or their approval policy or weekly quotas (requests). */
export async function updateMember(
  deps: Deps,
  actorId: string,
  userId: string,
  patch: MemberPatch,
  now: number,
): Promise<MemberDetail> {
  if (patch.role) await changeMemberRole(deps, actorId, userId, patch.role, now)
  else if (!(await deps.membersRepo.get(userId))) throw new ResourceNotFoundError('Member not found.')
  if (patch.autoApprove !== undefined || patch.weeklyQuotas) {
    await changeRequestPolicy(deps, userId, patch, now)
  }
  return getMember(deps, userId, now)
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
