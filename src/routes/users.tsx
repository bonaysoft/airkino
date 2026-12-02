import type { MemberDetail, MemberDevice, MemberSummary, MemberWatching, RequestKind } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { KeyRound, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, SegmentedControl, ToolbarSpacer } from '@/components/app-shell/page-header'
import { dateLocale } from '@/components/requests/request-status'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { deviceName } from '@/features/account/account-settings'
import {
  AddMemberDialog,
  RemoveMemberDialog,
  ResetPasswordDialog,
  WeeklyQuotaDialog,
} from '@/features/members/member-dialogs'
import { getMember, listMembers, type MemberPatch, updateMember } from '@/lib/api'
import { useSession } from '@/lib/identity'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

export { generateInitialPassword } from '@/features/members/member-dialogs'

type Translate = (key: string, options?: Record<string, unknown>) => string

const AVATAR_COLORS = ['#e8c27a', '#9fb8d8', '#c49ad0', '#8fd19e', '#d9a07a', '#e89a9a', '#9ad0c4']
const QUOTA_KINDS: RequestKind[] = ['movie', 'tv', 'music', 'book']
const ROW_GRID = 'grid grid-cols-[40px_minmax(0,1fr)_auto] gap-4 md:grid-cols-[40px_minmax(0,1fr)_120px_150px_110px]'

/**
 * Admin › Users (admin-users.html): the members on the left with how they request, what they
 * are watching and their requests this month; the chosen member's details and policy on the right.
 */
export function UsersPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const members = useQuery({ queryKey: queryKeys.members.root, queryFn: listMembers })
  const [adding, setAdding] = useState(false)
  const items = members.data ?? []
  const selectedId = items.some((item) => item.id === searchParams.get('member'))
    ? (searchParams.get('member') as string)
    : items[0]?.id

  function select(id: string | null) {
    const params = new URLSearchParams(searchParams)
    if (id) params.set('member', id)
    else params.delete('member')
    setSearchParams(params, { replace: true })
  }

  return (
    <>
      <PageHeader
        title={t('navAdminUsers')}
        meta={members.data ? <PageHeaderCount>{members.data.length}</PageHeaderCount> : null}
        toolbar={
          <>
            <ToolbarSpacer />
            <Button type="button" onClick={() => setAdding(true)}>
              <Plus data-icon="inline-start" />
              {t('usersAddMember')}
            </Button>
          </>
        }
      />
      <main className="mx-auto grid w-full min-w-0 max-w-[1680px] grid-cols-1 items-start gap-[18px] p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:p-8">
        <section
          aria-label={t('navAdminUsers')}
          className="overflow-hidden rounded-2xl border border-line bg-ground-raise"
        >
          <div className={cn(ROW_GRID, 'border-line border-b px-[18px] py-2.5 font-semibold text-[12px] text-ink-3')}>
            <span />
            <span>{t('usersColumnMember')}</span>
            <span className="max-md:hidden">{t('usersColumnRequests')}</span>
            <span className="max-md:hidden">{t('usersColumnWatching')}</span>
            <span className="text-right">{t('usersColumnMonth')}</span>
          </div>
          {members.isPending ? (
            <div className="flex flex-col gap-3 p-[18px]">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : (
            <ul>
              {items.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  selected={member.id === selectedId}
                  onSelect={() => select(member.id)}
                />
              ))}
            </ul>
          )}
        </section>
        {selectedId ? <MemberPanel userId={selectedId} onRemoved={() => select(null)} /> : null}
      </main>
      <AddMemberDialog open={adding} onOpenChange={setAdding} />
    </>
  )
}

function MemberRow({ member, selected, onSelect }: { member: MemberSummary; selected: boolean; onSelect: () => void }) {
  const { t, i18n } = useTranslation()
  return (
    <li className="border-line border-t first:border-t-0">
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={onSelect}
        className={cn(
          ROW_GRID,
          'w-full items-center px-[18px] py-3.5 text-left transition-colors hover:bg-glass',
          selected && 'bg-glass-hover hover:bg-glass-hover',
        )}
      >
        <MemberAvatar member={member} />
        <span className="min-w-0">
          <b className="flex items-center gap-1.5 truncate font-semibold text-[15px]">
            <span className="truncate">{member.name}</span>
            {member.role === 'admin' ? <RoleChip>{t('administrator')}</RoleChip> : null}
          </b>
          <small className="mt-0.5 block truncate text-[12px] text-ink-3">
            {member.mustChangePassword ? t('usersWaitingFirstSignIn') : lastActive(member, t, i18n.language)}
          </small>
        </span>
        <span className="max-md:hidden">
          <ApprovalDot autoApprove={member.autoApprove} />
        </span>
        <span className="min-w-0 max-md:hidden">
          <WatchingLine watching={member.watching} />
        </span>
        <span className="text-right text-[13px] text-ink-2 tabular-nums">
          {t('usersMonthRequests', { count: member.monthRequests })}
        </span>
      </button>
    </li>
  )
}

function MemberPanel({ userId, onRemoved }: { userId: string; onRemoved: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const session = useSession()
  const detail = useQuery({ queryKey: queryKeys.members.detail(userId), queryFn: () => getMember(userId) })
  const [quota, setQuota] = useState<MemberDetail | null>(null)
  const [removing, setRemoving] = useState<MemberDetail | null>(null)
  const [resetting, setResetting] = useState<MemberDetail | null>(null)

  const change = useMutation({
    mutationFn: (patch: MemberPatch) => updateMember(userId, patch),
    onSuccess: (updated) => queryClient.setQueryData(queryKeys.members.detail(userId), updated),
    onError: () => toast.error(t('usersChangeFailed')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.members.root }),
  })

  const member = detail.data
  if (!member) {
    return (
      <aside className="rounded-2xl border border-line bg-ground-raise p-5">
        <Skeleton className="h-14" />
      </aside>
    )
  }
  const admin = member.role === 'admin'
  const self = session.data?.user?.id === member.id

  return (
    <aside
      aria-label={member.name}
      className="overflow-hidden rounded-2xl border border-line bg-ground-raise lg:sticky lg:top-[84px]"
    >
      <div className="flex items-center gap-3.5 p-5">
        <MemberAvatar member={member} large />
        <div className="min-w-0">
          <b className="block truncate font-semibold text-[19px]">{member.name}</b>
          <small className="mt-1 block truncate text-[13px] text-ink-3">
            {admin ? t('administrator') : t('usersRoleMember')} · {member.email}
          </small>
        </div>
      </div>
      <dl className="grid grid-cols-3 border-line border-t">
        <Stat value={member.monthRequests} label={t('usersStatRequests')} />
        <Stat value={member.monthWatched} label={t('usersStatWatched')} />
        <Stat value={member.devices.length} label={t('usersStatDevices')} />
      </dl>

      <h3 className="border-line border-t px-5 pt-4 pb-2.5 font-semibold text-[12px] text-ink-3">
        {t('usersRecentRequests')}
      </h3>
      {member.recentRequests.length ? (
        <ul className="flex gap-2 overflow-hidden px-5 pb-[18px]">
          {member.recentRequests.map((request) => (
            <li key={request.id} className="w-[52px] flex-none" title={request.title}>
              {request.imageUrl ? (
                <img
                  src={request.imageUrl}
                  alt={request.title}
                  className="aspect-[2/3] w-full rounded-[5px] object-cover"
                />
              ) : (
                <span className="grid aspect-[2/3] w-full place-items-center rounded-[5px] bg-glass p-1 text-center text-[10px] text-ink-3 leading-tight">
                  {request.title}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-[18px] text-[13px] text-ink-3">{t('usersNoRequests')}</p>
      )}

      <PanelRow
        label={t('usersAutoApprove')}
        hint={admin ? t('usersAdminAlwaysApproved') : t('usersAutoApproveHint')}
        labelId="member-auto-approve"
      >
        <Switch
          aria-labelledby="member-auto-approve"
          checked={member.autoApprove}
          disabled={admin || change.isPending}
          onCheckedChange={(checked) => change.mutate({ autoApprove: checked })}
        />
      </PanelRow>
      <PanelRow label={t('usersWeeklyQuota')} hint={admin ? t('usersQuotaAdmin') : quotaSummary(member, t)}>
        {admin ? null : (
          <Button type="button" variant="secondary" size="sm" onClick={() => setQuota(member)}>
            {t('usersQuotaSet')}
          </Button>
        )}
      </PanelRow>
      <PanelRow
        label={t('usersDevices')}
        hint={
          member.devices.length ? member.devices.map((device) => deviceLabel(device)).join(' · ') : t('usersNoDevices')
        }
      />
      <PanelRow label={t('usersRole')} hint={self ? t('usersRoleSelfHint') : undefined}>
        {self ? null : (
          <SegmentedControl
            label={t('usersRole')}
            value={member.role}
            options={[
              { value: 'user', label: t('usersRoleMember') },
              { value: 'admin', label: t('administrator') },
            ]}
            onValueChange={(role) => change.mutate({ role })}
          />
        )}
      </PanelRow>
      {admin ? null : (
        <PanelRow label={t('usersResetPassword')} hint={t('usersResetPasswordHint')}>
          <Button type="button" variant="secondary" size="sm" onClick={() => setResetting(member)}>
            <KeyRound data-icon="inline-start" />
            {t('usersResetPassword')}
          </Button>
        </PanelRow>
      )}
      {self ? null : (
        <PanelRow
          label={<span className="text-[#f08a7e]">{t('usersRemoveTitle')}</span>}
          hint={admin ? t('usersRemoveAdminHint') : t('usersRemoveHint')}
        >
          <Button type="button" variant="destructive" size="sm" disabled={admin} onClick={() => setRemoving(member)}>
            {t('usersRemove')}
          </Button>
        </PanelRow>
      )}

      <WeeklyQuotaDialog member={quota} onClose={() => setQuota(null)} />
      <ResetPasswordDialog member={resetting} onClose={() => setResetting(null)} />
      <RemoveMemberDialog
        member={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => {
          setRemoving(null)
          onRemoved()
        }}
      />
    </aside>
  )
}

function PanelRow({
  label,
  hint,
  labelId,
  children,
}: {
  label: ReactNode
  hint?: string
  labelId?: string
  children?: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 border-line border-t px-5 py-3.5 text-[14px]">
      <div className="min-w-0 flex-1">
        <span id={labelId}>{label}</span>
        {hint ? <small className="mt-0.5 block text-[12px] text-ink-3">{hint}</small> : null}
      </div>
      {children}
    </div>
  )
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col-reverse px-5 py-3.5 [&+&]:border-line [&+&]:border-l">
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd className="font-semibold text-[20px] tabular-nums">{value}</dd>
    </div>
  )
}

function RoleChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[22px] flex-none items-center rounded-[5px] bg-glass-hover px-[7px] font-semibold text-[12px] text-ink-2">
      {children}
    </span>
  )
}

function ApprovalDot({ autoApprove }: { autoApprove: boolean }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center gap-[7px] whitespace-nowrap text-[13px] text-ink-2">
      <i className={cn('size-2 rounded-full', autoApprove ? 'bg-ready' : 'bg-[#e8c27a]')} />
      {autoApprove ? t('usersAutoApprove') : t('usersNeedsApproval')}
    </span>
  )
}

function WatchingLine({ watching }: { watching: MemberWatching | null }) {
  const { t } = useTranslation()
  if (!watching) return <span className="text-[12px] text-ink-3">—</span>
  return (
    <span className="flex min-w-0 items-center gap-2 text-[12px] text-ink-2">
      {watching.imageUrl ? (
        <img src={watching.imageUrl} alt="" className="h-[27px] w-12 flex-none rounded-[4px] object-cover" />
      ) : null}
      <span className="truncate">{t('usersWatchingNow', { title: watchingTitle(watching) })}</span>
    </span>
  )
}

function MemberAvatar({ member, large }: { member: Pick<MemberSummary, 'id' | 'name'>; large?: boolean }) {
  return (
    <span
      aria-hidden="true"
      style={{ background: avatarColor(member.id) }}
      className={cn(
        'grid flex-none place-items-center rounded-full font-bold text-[#14110d]',
        large ? 'size-14 text-[20px]' : 'size-10 text-[15px]',
      )}
    >
      {member.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function avatarColor(id: string): string {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] as string
}

function watchingTitle(watching: MemberWatching): string {
  if (watching.kind === 'movie' || watching.seasonNumber === null || watching.episodeNumber === null) {
    return watching.title
  }
  return `${watching.title} S${watching.seasonNumber}E${watching.episodeNumber}`
}

function lastActive(member: Pick<MemberSummary, 'lastActiveAt'>, t: Translate, language: string): string {
  if (!member.lastActiveAt) return t('usersNeverActive')
  return t('usersLastActive', { when: dayjs(member.lastActiveAt).locale(dateLocale(language)).fromNow() })
}

function quotaSummary(member: Pick<MemberSummary, 'weeklyQuotas'>, t: Translate): string {
  const set = QUOTA_KINDS.filter((kind) => member.weeklyQuotas[kind] !== null)
  if (!set.length) return t('usersQuotaNone')
  return set.map((kind) => `${t(`usersQuotaKind_${kind}`)} ${member.weeklyQuotas[kind]}`).join(' · ')
}

function deviceLabel(device: MemberDevice): string {
  if (device.kind === 'browser') return device.userAgent ? deviceName(device.userAgent) : 'Browser'
  return [device.device, device.client].filter(Boolean).join(' · ')
}
