import { monthStart, REMOVED_MEMBER_RETENTION_MS } from '@server/domain/request-quota'
import {
  type MemberDetail,
  type MemberDevice,
  type MemberSummary,
  type MemberWatching,
  NO_WEEKLY_QUOTAS,
  type WeeklyQuotas,
} from '@shared/types'
import type { Deps } from './deps'
import { assertProFeature } from './editions'
import { imageUrl } from './library-titles'
import type { MemberRecord, MembersRepo, RequestPolicy } from './ports'
import { ResourceConflictError, ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

const RECENT_REQUESTS = 6

/** An administrator may not change their own role or remove themselves, so a library always keeps one. */
export class MemberSelfChangeError extends ResourceConflictError {}

export interface MemberPatch {
  autoApprove?: boolean
  weeklyQuotas?: Partial<WeeklyQuotas>
  role?: 'admin' | 'user'
}

export async function listMembers(deps: Deps, now: number): Promise<MemberSummary[]> {
  const members = await repo(deps).list()
  const [policies, requestCounts, watching] = await Promise.all([
    deps.requestPoliciesRepo?.list() ?? new Map<string, RequestPolicy>(),
    deps.requestsRepo.countMadeSinceByUser(monthStart(now)),
    Promise.all(members.map((member) => currentlyWatching(deps, member.id))),
  ])
  return members.map((member, index) =>
    summary(member, policies.get(member.id), requestCounts.get(member.id) ?? 0, watching[index] ?? null),
  )
}

export async function getMember(deps: Deps, userId: string, now: number): Promise<MemberDetail> {
  const member = await repo(deps).get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  const since = monthStart(now)
  const [policy, made, watching, watched, recent, devices] = await Promise.all([
    deps.requestPoliciesRepo?.get(userId),
    deps.requestsRepo.listMadeSince(userId, since),
    currentlyWatching(deps, userId),
    repo(deps).countPlayedSince(userId, since),
    deps.requestsRepo.list({ requestedByUserId: userId, page: 1, pageSize: RECENT_REQUESTS }),
    repo(deps).listDevices(userId),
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
  const member = await repo(deps).get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  if (patch.role && patch.role !== member.role) {
    if (userId === actorId) throw new MemberSelfChangeError('You cannot change your own role.')
    await repo(deps).setRole(userId, patch.role, now)
  }
  // Weekly quotas are Pro (ADR 0010): setting one needs Pro; lifting one (null) never does.
  if (patch.weeklyQuotas && Object.values(patch.weeklyQuotas).some((value) => value !== null && value !== undefined)) {
    await assertProFeature(deps, 'weeklyQuotas')
  }
  if (patch.autoApprove !== undefined || patch.weeklyQuotas) {
    const policies = deps.requestPoliciesRepo
    if (!policies) throw new ResourceUnavailableError('Request policies are not configured.')
    const current = await policies.get(userId)
    await policies.update(
      userId,
      {
        ...(patch.autoApprove === undefined ? {} : { autoApprove: patch.autoApprove }),
        ...(patch.weeklyQuotas ? { weeklyQuotas: { ...current.weeklyQuotas, ...patch.weeklyQuotas } } : {}),
      },
      now,
    )
  }
  return getMember(deps, userId, now)
}

/**
 * Removes a member: they can no longer sign in or use their app passwords, and their data is
 * deleted 30 days later. An administrator is made a member before they can be removed.
 */
export async function removeMember(deps: Deps, actorId: string, userId: string, now: number): Promise<void> {
  const member = await repo(deps).get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  if (userId === actorId) throw new MemberSelfChangeError('You cannot remove yourself.')
  if (member.role === 'admin') throw new MemberSelfChangeError('Make the administrator a member before removing them.')
  await repo(deps).remove(userId, now)
}

/** Deletes the members removed more than 30 days ago, with their data. */
export async function purgeRemovedMembers(deps: Deps, now: number): Promise<number> {
  return deps.membersRepo ? deps.membersRepo.purgeRemoved(now - REMOVED_MEMBER_RETENTION_MS) : 0
}

function repo(deps: Deps): MembersRepo {
  if (!deps.membersRepo) throw new ResourceUnavailableError('Members are not configured.')
  return deps.membersRepo
}

function summary(
  member: MemberRecord,
  policy: RequestPolicy | undefined,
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
