import {
  AUTHOR_FOLLOW_FORMATS,
  type AuthorFollowFormat,
  type Subscription,
  type SubscriptionInput,
  type SubscriptionMode,
  type SubscriptionScope,
  type SubscriptionSubject,
} from '@shared/types'
import type { TFunction } from 'i18next'
import { Bell, BellRing, Check, ChevronDown, UserPlus } from 'lucide-react'
import { type ComponentProps, type ReactElement, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useChangeFollow, useFollow, useUnfollow } from '@/hooks/use-subscription-queries'
import { cn } from '@/lib/utils'
import { ActionSibling, primaryClassName, quietClassName } from '@/routes/title-page'

/**
 * How the control looks: the pill beside an artist's or author's name, the 52px icon beside a
 * series' primary action, or the small chip under a follow on Saved.
 */
export type FollowControlLook = 'pill' | 'icon' | 'chip'

/** What a follow is set to; a new follow tells of new works until the member picks otherwise. */
interface FollowChoice {
  mode: SubscriptionMode
  scope: SubscriptionScope
  bookFormats: AuthorFollowFormat
}

/**
 * Follow (ADR 0022; 关注 for an artist or author, 追更 for a series). It opens a choice between
 * being told of new works, the default, and having them requested, with how far back and, for an
 * author, the formats; once followed, the same menu changes that choice or stops the follow.
 */
export function FollowControl({
  subject,
  subjectKey,
  name,
  follow,
  look,
}: {
  subject: SubscriptionSubject
  subjectKey: string
  name: string
  /** The member's live follow; undefined while it is read. */
  follow: Subscription | null | undefined
  look: FollowControlLook
}) {
  const { t } = useTranslation()
  const create = useFollow()
  const change = useChangeFollow()
  const unfollow = useUnfollow()
  const busy = follow === undefined || create.isPending || change.isPending || unfollow.isPending
  const failed = (error: unknown) => toast.error(error instanceof Error ? error.message : t('followFailed'))

  const start = (input: SubscriptionInput) =>
    create.mutate(
      { subjectKey, ...input },
      { onSuccess: () => toast.success(t(`followDone_${subject}`, { name })), onError: failed },
    )
  const stop = () =>
    unfollow.mutate(subjectKey, {
      onSuccess: () => toast.success(t(`followStopped_${subject}`, { name })),
      onError: failed,
    })

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={busy}
        render={<FollowTrigger look={look} subject={subject} follow={follow ?? null} disabled={busy} />}
      />
      <DropdownMenuContent align="start" sideOffset={8} className="w-72 rounded-xl p-1.5">
        {follow ? (
          <FollowChoices
            subject={subject}
            choice={choiceOf(follow)}
            onChange={(input) =>
              change.mutate(
                { subjectKey, ...input },
                { onSuccess: () => toast.success(t('followChanged')), onError: failed },
              )
            }
          />
        ) : (
          <NewFollowChoices subject={subject} onFollow={start} />
        )}
        {follow ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="rounded-lg px-2.5 py-2 text-[14px]" onClick={stop}>
              {t(`followStop_${subject}`)}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A new follow's choice, kept until the member confirms with Follow. */
function NewFollowChoices({
  subject,
  onFollow,
}: {
  subject: SubscriptionSubject
  onFollow: (input: SubscriptionInput) => void
}) {
  const { t } = useTranslation()
  const [choice, setChoice] = useState<FollowChoice>({ mode: 'notify', scope: 'new', bookFormats: 'ebook' })
  return (
    <>
      <FollowChoices
        subject={subject}
        choice={choice}
        onChange={(input) => setChoice((current) => ({ ...current, ...input }))}
      />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className="justify-center rounded-lg bg-brand px-2.5 py-2 font-semibold text-[14px] text-brand-ink focus:bg-brand focus:text-brand-ink"
        onClick={() => onFollow(inputOf(subject, choice))}
      >
        {t(`followAction_${subject}`)}
      </DropdownMenuItem>
    </>
  )
}

/** Told or requested; for a request of an artist or author, how far back, and an author's formats. */
function FollowChoices({
  subject,
  choice,
  onChange,
}: {
  subject: SubscriptionSubject
  choice: FollowChoice
  onChange: (input: Partial<FollowChoice>) => void
}) {
  const { t } = useTranslation()
  const item = 'rounded-lg px-2.5 py-2 text-[14px]'
  const requests = choice.mode === 'auto'
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{t('followHow')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={choice.mode}
          onValueChange={(mode) => onChange({ mode: mode as SubscriptionMode })}
        >
          <DropdownMenuRadioItem value="notify" className={item}>
            {t(`followModeNotify_${subject}`)}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="auto" className={item}>
            {t(`followModeAuto_${subject}`)}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      {requests && subject !== 'series' ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('followScope')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={choice.scope}
              onValueChange={(scope) => onChange({ scope: scope as SubscriptionScope })}
            >
              <DropdownMenuRadioItem value="new" className={item}>
                {t('followScopeNew')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="all" className={item}>
                {t('followScopeAll')}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </>
      ) : null}
      {requests && subject === 'author' ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t('bookFollowFormat')}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={choice.bookFormats}
              onValueChange={(bookFormats) => onChange({ bookFormats: bookFormats as AuthorFollowFormat })}
            >
              {AUTHOR_FOLLOW_FORMATS.map((value) => (
                <DropdownMenuRadioItem key={value} value={value} className={item}>
                  {t(`bookFollowFormat_${value}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  )
}

/** The button the control shows: what it does while not followed, and that it is followed once it is. */
function FollowTrigger({
  look,
  subject,
  follow,
  ...props
}: {
  look: FollowControlLook
  subject: SubscriptionSubject
  follow: Subscription | null
} & Omit<ComponentProps<'button'>, 'children'>): ReactElement {
  const { t } = useTranslation()
  const label = follow ? t(`followingState_${subject}`) : t(`followAction_${subject}`)
  const hint = follow ? followLine(follow, t) : undefined
  if (look === 'icon') {
    return (
      <ActionSibling
        label={label}
        title={hint ?? label}
        pressed={Boolean(follow)}
        aria-pressed={Boolean(follow)}
        {...props}
      >
        {follow ? (
          <BellRing className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
        ) : (
          <Bell className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
        )}
      </ActionSibling>
    )
  }
  if (look === 'chip') {
    return (
      <button
        type="button"
        title={hint}
        {...props}
        className="mt-2 inline-flex h-8 items-center gap-1 rounded-full bg-glass px-3.5 font-semibold text-[13px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-60"
      >
        {label}
        <ChevronDown className="size-3.5" strokeWidth={2} aria-hidden="true" />
      </button>
    )
  }
  return (
    <button
      type="button"
      title={hint}
      aria-pressed={Boolean(follow)}
      {...props}
      className={cn(primaryClassName, quietClassName, 'disabled:opacity-70')}
    >
      {follow ? (
        <Check className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
      ) : (
        <UserPlus className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
      )}
      {label}
    </button>
  )
}

/** What a follow does, in a line: `Requests new books · Ebook`, or how many new works it has. */
export function followLine(follow: Subscription, t: TFunction): string {
  if (follow.mode === 'notify') {
    return follow.newCount > 0 ? t('followNewWorks', { count: follow.newCount }) : t('followNoNewWorks')
  }
  if (follow.subject === 'series') return t('followLineAuto_series')
  const requests = t(follow.scope === 'all' ? 'followLineAuto_all' : 'followLineAuto_new')
  return follow.subject === 'author'
    ? `${requests} · ${t(`bookFollowFormat_${follow.bookFormats ?? 'ebook'}`)}`
    : requests
}

function choiceOf(follow: Subscription): FollowChoice {
  return { mode: follow.mode, scope: follow.scope ?? 'new', bookFormats: follow.bookFormats ?? 'ebook' }
}

/** What a new follow sends: a scope only to an artist's or author's requests, formats only to an author's. */
function inputOf(subject: SubscriptionSubject, choice: FollowChoice): SubscriptionInput {
  if (choice.mode === 'notify') return { mode: 'notify' }
  if (subject === 'series') return { mode: 'auto' }
  if (subject === 'artist') return { mode: 'auto', scope: choice.scope }
  return { mode: 'auto', scope: choice.scope, bookFormats: choice.bookFormats }
}
