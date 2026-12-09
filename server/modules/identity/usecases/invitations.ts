import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { assertProFeature, type Events, type SiteSettings } from '@server/modules/platform'
import { NO_WEEKLY_QUOTAS } from '@shared/types/requests'
import { hashSecret, randomToken } from '../domain/credentials'
import type { Accounts, Mailer, MembersRepo, UserInvitationsRepo, UserSettings } from '../ports'
import { removeMember } from './members'

export const INVITATION_SECONDS = 7 * 24 * 60 * 60
export const INVITATION_PATH = '/join'

export interface InvitationDeps {
  accounts: Accounts
  membersRepo: MembersRepo
  invitationsRepo: UserInvitationsRepo
  userSettings: UserSettings
  siteSettings: SiteSettings
  mailer: Mailer | undefined
}

export interface CreatedInvitation {
  id: string
  memberId: string
  email: string
  expiresAt: string
  link: string
  mailed: boolean
}

export interface OpenInvitation {
  memberId: string
  name: string
  email: string
  expiresAt: string
}

export class MemberAlreadyExistsError extends ResourceConflictError {}

export class InvitationUnusableError extends ResourceNotFoundError {}

export async function inviteMember(
  deps: InvitationDeps,
  inviter: { id: string; name: string },
  input: { name: string; email: string },
  origin: string,
  now: number,
): Promise<CreatedInvitation> {
  await assertProFeature(deps, 'emailInvites')
  const email = input.email.trim().toLowerCase()
  const name = input.name.trim()
  const known = await deps.membersRepo.findByEmail(email)
  const waiting = known ? await deps.invitationsRepo.findLiveForUser(known.id) : null
  if (known && !waiting) {
    throw new MemberAlreadyExistsError('That address already belongs to a member who can sign in.')
  }
  const memberId = known ? known.id : await addInvitedMember(deps, { name, email }, now)
  if (waiting) await deps.invitationsRepo.revoke(waiting.id, now)

  const token = randomToken()
  const id = generateUuidV7(now)
  const expiresAt = now + INVITATION_SECONDS * 1000
  await deps.invitationsRepo.create({ id, userId: memberId, tokenHash: await hashSecret(token), expiresAt }, now)
  const link = `${origin}${INVITATION_PATH}?token=${encodeURIComponent(token)}`
  if (deps.mailer) await deps.mailer.send({ to: email, ...invitationMail(inviter.name, link) })
  return { id, memberId, email, expiresAt: new Date(expiresAt).toISOString(), link, mailed: Boolean(deps.mailer) }
}

export async function readInvitation(deps: InvitationDeps, token: string, now: number): Promise<OpenInvitation> {
  const invitation = await usable(deps, token, now)
  const member = await deps.membersRepo.get(invitation.userId)
  if (!member) throw new InvitationUnusableError('This invitation has expired or was already used.')
  return {
    memberId: member.id,
    name: member.name,
    email: member.email,
    expiresAt: new Date(invitation.expiresAt).toISOString(),
  }
}

export async function acceptInvitation(
  deps: InvitationDeps,
  token: string,
  password: string,
  headers: Headers,
  now: number,
): Promise<Headers | null> {
  const invitation = await usable(deps, token, now)
  const member = await deps.membersRepo.get(invitation.userId)
  if (!member) throw new InvitationUnusableError('This invitation has expired or was already used.')
  await deps.accounts.replacePassword(member.id, password)
  await deps.invitationsRepo.accept(invitation.id, now)
  return deps.accounts.signIn(member.email, password, headers)
}

export async function revokeInvitation(
  deps: InvitationDeps & { events: Events },
  actorId: string,
  invitationId: string,
  now: number,
): Promise<void> {
  const invitation = await deps.invitationsRepo.get(invitationId)
  if (!invitation) throw new InvitationUnusableError('That invitation is no longer waiting.')
  await removeMember(deps, actorId, invitation.userId, now)
  await deps.invitationsRepo.revoke(invitationId, now)
}

async function addInvitedMember(deps: InvitationDeps, member: { name: string; email: string }, now: number) {
  const memberId = await deps.accounts.createMember({ ...member, password: randomToken() })
  await deps.userSettings.set(
    memberId,
    'request_policy',
    { autoApprove: true, weeklyQuotas: { ...NO_WEEKLY_QUOTAS } },
    now,
  )
  return memberId
}

async function usable(deps: InvitationDeps, token: string, now: number) {
  const invitation = await deps.invitationsRepo.findLiveByTokenHash(await hashSecret(token))
  if (!invitation || invitation.expiresAt <= now) {
    throw new InvitationUnusableError('This invitation has expired or was already used.')
  }
  return invitation
}

function invitationMail(inviter: string, link: string) {
  return {
    subject: '邀请你加入 Airtrove / You are invited to Airtrove',
    text: [
      `${inviter} 邀请你加入 Airtrove，一个私人的影音书库。打开下面的链接设置你自己的密码，链接 7 天内有效：`,
      link,
      '如果这封邮件不是给你的，忽略即可。',
      '',
      `${inviter} invited you to Airtrove, a private media library. Open the link below to choose your own password. It works for seven days:`,
      link,
      'If this was not meant for you, ignore this email.',
    ].join('\n'),
  }
}
