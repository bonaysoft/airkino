import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { defineEvent, type Events } from '@server/modules/platform'
import type { MembersRepo } from '../ports'

/** How long a removed member's data is kept before it is deleted. */
export const REMOVED_MEMBER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

type MemberDeps = { membersRepo: MembersRepo }

/** The members Community's members limit counts (ADR 0010), administrators included, by name. */
export async function countedMembers(deps: MemberDeps): Promise<string[]> {
  return (await deps.membersRepo.list()).map((member) => member.name || member.email)
}

/** An administrator may not change their own role or remove themselves, so a library always keeps one. */
export class MemberSelfChangeError extends ResourceConflictError {}

/** Makes a member an administrator, or an administrator a member. */
export async function changeMemberRole(
  deps: MemberDeps,
  actorId: string,
  userId: string,
  role: 'admin' | 'user',
  now: number,
): Promise<void> {
  const member = await deps.membersRepo.get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  if (role === member.role) return
  if (userId === actorId) throw new MemberSelfChangeError('You cannot change your own role.')
  await deps.membersRepo.setRole(userId, role, now)
}

/**
 * Removes a member: they can no longer sign in or use their app passwords, and their data is
 * deleted 30 days later. An administrator is made a member before they can be removed.
 */
export async function removeMember(deps: MemberDeps, actorId: string, userId: string, now: number): Promise<void> {
  const member = await deps.membersRepo.get(userId)
  if (!member) throw new ResourceNotFoundError('Member not found.')
  if (userId === actorId) throw new MemberSelfChangeError('You cannot remove yourself.')
  if (member.role === 'admin') throw new MemberSelfChangeError('Make the administrator a member before removing them.')
  await deps.membersRepo.remove(userId, now)
}

/**
 * A member was deleted for good, 30 days after their removal (ADR 0025): the modules that keep
 * rows of theirs without a foreign key to users delete or clear them.
 */
export const memberRemoved = defineEvent<{ userId: string }>('member.removed')

/** Deletes the members removed more than 30 days ago, with their data, and tells of each. */
export async function purgeRemovedMembers(deps: MemberDeps & { events: Events }, now: number): Promise<number> {
  const purged = await deps.membersRepo.purgeRemoved(now - REMOVED_MEMBER_RETENTION_MS)
  for (const userId of purged) await deps.events.publish(memberRemoved({ userId }))
  return purged.length
}
