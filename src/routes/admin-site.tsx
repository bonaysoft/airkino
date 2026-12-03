import type { EditionSummary, EditionUsageItem } from '@shared/editions'
import type { InstanceSettings, InstanceSettingsPatch } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { ArrowUpRight, Minus, Plus, Star } from 'lucide-react'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminGlyph } from '@/components/admin/admin-glyphs'
import { AdminBar, AdminMain, adminButtonClass, adminButtonLightClass, DotLabel } from '@/components/admin/admin-ui'
import { BrandMark } from '@/components/app-shell/app-sidebar'
import { dateLocale } from '@/components/requests/request-status'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { PendingClaim, useCloudClaim, useLicenseSync } from '@/features/license/cloud-account'
import { useEdition } from '@/features/license/pro-gate'
import { ApiError, getInstanceSettings, updateInstanceSettings } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

const PRO_OFFER = ['proOfferLimits', 'proOfferVersions', 'proOfferTranslation', 'proOfferQuotas', 'proOfferHosted']

/**
 * Admin › Site: merges the former Instance and License pages into one surface. The edition card
 * comes first (the site, its cloud account and what it uses, with the Pro offer folded into its
 * foot on Community), then the settings as grouped rows: label and explanation on the left, the
 * current value and its action on the right, editing inline beneath.
 */
export function AdminSitePage() {
  const { t } = useTranslation()
  const edition = useEdition()
  const settings = useQuery({ queryKey: queryKeys.instanceSettings, queryFn: getInstanceSettings })
  const loading = edition.isLoading && settings.isLoading

  return (
    <>
      <AdminBar title={t('navAdminSite')} />
      <AdminMain>
        {loading ? <p className="text-[14px] text-ink-3">{t('loading')}</p> : null}
        {edition.data ? (
          <div id="license">
            <EditionCard summary={edition.data} />
          </div>
        ) : null}
        {settings.data ? <SiteSettings settings={settings.data} /> : null}
      </AdminMain>
    </>
  )
}

function maskClientId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id
}

function ProCrest() {
  return (
    <span className="site-pro-crest inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full px-2.5 font-bold text-[11px] tracking-[0.08em]">
      <Star className="size-2.5 fill-current" aria-hidden="true" />
      PRO
    </span>
  )
}

/**
 * The instance's edition card: Airkino and its edition, the cloud account with its actions, usage of
 * each limited resource, and on Community the Pro offer as the card's foot.
 */
function EditionCard({ summary }: { summary: EditionSummary }) {
  const { t, i18n } = useTranslation()
  const sync = useLicenseSync()
  const account = summary.account
  const isPro = summary.edition === 'pro'
  const { claim, clearClaim, start } = useCloudClaim(Boolean(account))
  const full = summary.usage.filter((item) => item.max !== null && item.used >= item.max).length
  const synced = summary.license?.syncedAt
    ? t('licenseSyncedAt', { time: dayjs(summary.license.syncedAt).locale(dateLocale(i18n.language)).fromNow() })
    : null

  return (
    <section
      aria-labelledby="site-edition-title"
      className={cn('overflow-hidden rounded-2xl border border-line bg-ground-raise', isPro && 'site-edition-pro')}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-4 px-5 py-5 sm:px-6">
        <BrandMark className="size-12" />
        <div className="min-w-0 flex-1 basis-[240px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="site-edition-title"
              className="truncate font-bold text-[20px] text-ink leading-tight tracking-[-0.02em]"
            >
              Airkino
            </h2>
            {isPro ? (
              <ProCrest />
            ) : (
              <span className="inline-flex h-[22px] items-center rounded-full bg-glass-hover px-2.5 font-semibold text-[11.5px] text-ink-2">
                {t('editionCommunity')}
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] text-ink-3 leading-relaxed">
            {account ? (
              <>
                {t('cloudAccount')} <strong className="font-semibold text-ink-2">{account.name}</strong>
                {' · '}
                {isPro
                  ? t('siteProUnlocked')
                  : `${t('editionCommunityLead', { count: summary.usage.length })}${
                      full > 0 ? t('editionCommunityFull', { count: full }) : ''
                    }`}
                {synced ? ` · ${synced}` : null}
              </>
            ) : (
              <>
                {t('cloudAccountNotConnected')} · {isPro ? t('siteProUnlocked') : t('cloudAccountLead')}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {account ? (
            <>
              <button
                type="button"
                className={adminButtonClass}
                disabled={sync.isPending}
                onClick={() => sync.mutate()}
              >
                <AdminGlyph name="refresh" />
                {t('licenseSyncNow')}
              </button>
              <a href={summary.manageUrl} target="_blank" rel="noreferrer" className={adminButtonClass}>
                {t('cloudAccountManage')}
                <ArrowUpRight aria-hidden="true" />
              </a>
            </>
          ) : claim ? null : (
            <button
              type="button"
              className={adminButtonLightClass}
              disabled={start.isPending}
              onClick={() => start.mutate()}
            >
              {t('cloudAccountConnect')}
            </button>
          )}
        </div>
      </div>

      {claim && !account ? (
        <div className="pb-5 [&>div]:mt-0">
          <PendingClaim claim={claim} onRestart={clearClaim} />
        </div>
      ) : null}

      <ul className="grid grid-cols-2 border-line border-t sm:grid-cols-3 lg:grid-cols-6">
        {summary.usage.map((item) => (
          <UsageCell key={item.limit} item={item} unlimited={isPro} />
        ))}
      </ul>

      {isPro ? null : <ProOffer summary={summary} />}
    </section>
  )
}

/** One limited resource: its name, how many are used against the limit, and which ones. */
function UsageCell({ item, unlimited }: { item: EditionUsageItem; unlimited: boolean }) {
  const { t } = useTranslation()
  const isFull = !unlimited && item.max !== null && item.used >= item.max
  const ratio = item.max ? Math.min(1, item.used / item.max) : 0
  const detail =
    [item.names.join(t('listSeparator')), item.limit === 'indexers' ? t('editionKnabenNotCounted') : null]
      .filter(Boolean)
      .join(' ') || null

  return (
    <li
      className="-mt-px -ml-px flex min-w-0 flex-col gap-2 border-line border-t border-l px-5 py-4 sm:px-6"
      data-full={isFull || undefined}
    >
      <span className="truncate font-medium text-[12.5px] text-ink-3">{t(`editionLimit_${item.limit}`)}</span>
      {unlimited || item.max === null ? (
        <div className="flex items-baseline gap-1">
          <b className="font-bold text-[22px] text-ink leading-none tracking-[-0.02em] tabular-nums">{item.used}</b>
          {unlimited ? (
            <span className="font-semibold text-[13px] text-pro" aria-hidden="true">
              / ∞
            </span>
          ) : null}
        </div>
      ) : (
        <b
          className={cn(
            'font-bold text-[22px] leading-none tracking-[-0.02em] tabular-nums',
            isFull ? 'text-pro' : 'text-ink',
          )}
        >
          {`${item.used} / ${item.max}`}
        </b>
      )}
      {unlimited || item.max === null ? null : (
        <span className="h-1 overflow-hidden rounded-full bg-glass-hover" aria-hidden="true">
          <i
            className={cn('block h-full rounded-full', isFull ? 'bg-pro' : 'bg-ink-2')}
            style={{ width: `${ratio * 100}%` }}
          />
        </span>
      )}
      <span className="line-clamp-2 text-[11.5px] text-ink-3 leading-snug">{detail ?? '—'}</span>
    </li>
  )
}

/** The Community card's foot: what Pro unlocks, and where it is bought. */
function ProOffer({ summary }: { summary: EditionSummary }) {
  const { t } = useTranslation()
  const sync = useLicenseSync()
  return (
    <section
      aria-labelledby="pro-offer-title"
      className="site-pro-band grid gap-x-8 gap-y-5 px-5 py-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_248px] lg:items-center"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <ProCrest />
          <h2 id="pro-offer-title" className="font-bold text-[16px] text-ink tracking-[-0.015em]">
            {t('siteProOfferTitle')}
          </h2>
          <span className="text-[12.5px] text-ink-3">{t('proOfferLead')}</span>
        </div>
        <ul className="mt-3.5 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {PRO_OFFER.map((key) => (
            <li key={key} className="flex items-start gap-2 text-[13px] text-ink-2 leading-snug">
              <AdminGlyph name="check" className="mt-0.5 shrink-0 text-pro" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-2">
        <a
          href={summary.proPurchaseUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-10 w-full items-center justify-center rounded-[10px] bg-pro px-4 font-bold text-[14px] text-pro-ink transition-opacity hover:opacity-90"
        >
          {t('proBuy')}
        </a>
        <p className="text-center text-[11.5px] text-ink-3 leading-snug">{t('proBuyHint')}</p>
        <button
          type="button"
          className="self-center font-semibold text-[12.5px] text-ink-2 underline-offset-4 transition-colors hover:text-ink hover:underline disabled:opacity-40"
          disabled={sync.isPending}
          onClick={() => sync.mutate()}
        >
          {t('proBoughtSync')}
        </button>
      </div>
    </section>
  )
}

/** The settings, in two groups of rows. */
function SiteSettings({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  return (
    <>
      <SettingsGroup id="site-services-heading" title={t('siteServicesTitle')}>
        <SiteOriginRow key={settings.site.origin ?? ''} settings={settings} />
        <MailRow key={settings.mail.from ?? ''} settings={settings} />
      </SettingsGroup>
      <SettingsGroup id="site-integrations-heading" title={t('siteIntegrationsTitle')}>
        <TraktRow key={`${settings.trakt.clientId}:${settings.trakt.configured}`} settings={settings} />
        <MusicTaggingRow settings={settings} />
        <StremioLimitRow settings={settings} />
      </SettingsGroup>
    </>
  )
}

function SettingsGroup({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="mb-3.5 font-bold text-[15px] text-ink">
        {title}
      </h2>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-ground-raise">
        {children}
      </div>
    </section>
  )
}

/**
 * One setting: its name, state and explanation on the left; its current value and action on the
 * right. While editing, `form` replaces the value and action and opens beneath.
 */
function SettingRow({
  title,
  titleFor,
  status,
  description,
  value,
  action,
  form,
}: {
  title: string
  titleFor?: string
  status?: ReactNode
  description: ReactNode
  value?: ReactNode
  action?: ReactNode
  form?: ReactNode
}) {
  const Title = titleFor ? 'label' : 'span'
  return (
    <div className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <div className={cn('min-w-0 flex-1', value ? 'basis-[280px]' : 'basis-0')}>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Title htmlFor={titleFor} className="font-semibold text-[14.5px] text-ink">
              {title}
            </Title>
            {status}
          </div>
          <p className="mt-1 max-w-[60ch] text-[12.5px] text-ink-3 leading-relaxed">{description}</p>
        </div>
        {form ? null : (
          <div
            className={cn(
              'flex min-w-0 max-w-full items-center justify-end gap-4',
              value && 'max-sm:w-full max-sm:justify-between',
            )}
          >
            {value}
            {action}
          </div>
        )}
      </div>
      {form ? <div className="mt-4 max-w-[560px]">{form}</div> : null}
    </div>
  )
}

function SettingValue({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return (
    <span className={cn('min-w-0 truncate text-[13px]', muted ? 'text-ink-3' : 'font-mono text-ink-2')}>
      {children}
    </span>
  )
}

function FormActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 pt-1">{children}</div>
}

const cancelClass = 'px-2 font-semibold text-[12.5px] text-ink-3 transition-colors hover:text-ink'

function useSaveSetting(onInvalid?: () => void) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (patch: InstanceSettingsPatch) => updateInstanceSettings(patch),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.instanceSettings, saved)
      toast.success(t('instanceSaved'))
    },
    onError: (failure) => {
      if (onInvalid && failure instanceof ApiError && failure.problemType === 'invalid-instance-setting') onInvalid()
      else toast.error(t('instanceSaveFailed'))
    },
  })
}

function SiteOriginRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const current = settings.site.origin ?? ''
  const fromEnvironment = settings.site.source === 'environment'
  const [editing, setEditing] = useState(!current && !fromEnvironment)
  const [origin, setOrigin] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const save = useSaveSetting(() => setError(t('siteOriginInvalid')))

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    save.mutate({ siteOrigin: origin.trim() }, { onSuccess: () => setEditing(false) })
  }

  return (
    <SettingRow
      title={t('siteOriginLabel')}
      titleFor={editing ? 'site-origin' : undefined}
      status={
        fromEnvironment ? (
          <span className="inline-flex h-5 items-center rounded-md bg-glass-hover px-2 font-semibold text-[11px] text-ink-2">
            {t('siteEnvManaged')}
          </span>
        ) : null
      }
      description={
        fromEnvironment ? t('siteOriginFromEnvironment') : current ? t('siteOriginLead') : t('siteOriginUnknown')
      }
      value={<SettingValue muted={!current}>{current || t('siteNotConfigured')}</SettingValue>}
      action={
        fromEnvironment ? null : (
          <button
            type="button"
            className={adminButtonClass}
            onClick={() => {
              setOrigin(current)
              setError(null)
              setEditing(true)
            }}
          >
            {t('siteEdit')}
          </button>
        )
      }
      form={
        editing ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-2.5">
            <Input
              id="site-origin"
              type="url"
              inputMode="url"
              placeholder={t('siteOriginPlaceholder')}
              value={origin}
              onChange={(event) => setOrigin(event.target.value)}
              aria-invalid={error ? true : undefined}
              className="font-mono text-[13px]"
              autoComplete="off"
              spellCheck={false}
            />
            {error ? (
              <p role="alert" className="text-[12.5px] text-danger">
                {error}
              </p>
            ) : null}
            {current ? <p className="text-[12.5px] text-in-flight">{t('siteOriginPasskeyWarning')}</p> : null}
            <FormActions>
              <button
                type="submit"
                className={adminButtonLightClass}
                disabled={origin.trim() === current || !origin.trim() || save.isPending}
              >
                {t('save')}
              </button>
              {current ? (
                <button
                  type="button"
                  className={cancelClass}
                  onClick={() => {
                    setOrigin(current)
                    setError(null)
                    setEditing(false)
                  }}
                >
                  {t('cancel')}
                </button>
              ) : null}
            </FormActions>
          </form>
        ) : null
      }
    />
  )
}

function MailRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const current = settings.mail.from ?? ''
  const [editing, setEditing] = useState(false)
  const [from, setFrom] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const save = useSaveSetting(() => setError(t('mailFromInvalid')))

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    save.mutate({ mailFrom: from.trim() || null }, { onSuccess: () => setEditing(false) })
  }

  return (
    <SettingRow
      title={t('mailFromLabel')}
      titleFor={editing ? 'mail-from' : undefined}
      status={
        !settings.mail.available ? (
          <DotLabel tone="warn">{t('siteMailUnavailableShort')}</DotLabel>
        ) : current ? (
          <DotLabel tone="ok">{t('siteMailReady')}</DotLabel>
        ) : null
      }
      description={settings.mail.available ? (editing ? t('mailFromHint') : t('mailLead')) : t('mailUnavailable')}
      value={<SettingValue muted={!current}>{current || t('siteNotConfigured')}</SettingValue>}
      action={
        <button
          type="button"
          className={adminButtonClass}
          onClick={() => {
            setFrom(current)
            setError(null)
            setEditing(true)
          }}
        >
          {current ? t('siteEdit') : t('siteConfigure')}
        </button>
      }
      form={
        editing ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-2.5">
            <Input
              id="mail-from"
              type="email"
              inputMode="email"
              placeholder={t('mailFromPlaceholder')}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              aria-invalid={error ? true : undefined}
              className="font-mono text-[13px]"
              autoComplete="off"
              spellCheck={false}
            />
            {error ? (
              <p role="alert" className="text-[12.5px] text-danger">
                {error}
              </p>
            ) : null}
            <FormActions>
              <button
                type="submit"
                className={adminButtonLightClass}
                disabled={from.trim() === current || save.isPending}
              >
                {t('save')}
              </button>
              <button
                type="button"
                className={cancelClass}
                onClick={() => {
                  setFrom(current)
                  setError(null)
                  setEditing(false)
                }}
              >
                {t('cancel')}
              </button>
            </FormActions>
          </form>
        ) : null
      }
    />
  )
}

function TraktRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const configured = settings.trakt.configured
  const [editing, setEditing] = useState(false)
  const [clientId, setClientId] = useState(settings.trakt.clientId ?? '')
  const [clientSecret, setClientSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useSaveSetting(() => setError(t('traktIncomplete')))

  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!clientId.trim() || (!configured && !clientSecret.trim())) {
      setError(t('traktIncomplete'))
      return
    }
    save.mutate(
      {
        trakt: { clientId: clientId.trim(), ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}) },
      },
      {
        onSuccess: () => {
          setClientSecret('')
          setEditing(false)
        },
      },
    )
  }

  const changed = clientId.trim() !== (settings.trakt.clientId ?? '') || clientSecret.trim() !== ''

  return (
    <SettingRow
      title={t('traktTitle')}
      status={configured ? <DotLabel tone="ok">{t('siteTraktConfigured')}</DotLabel> : null}
      description={t('traktLead')}
      value={
        configured && settings.trakt.clientId ? (
          <SettingValue>{maskClientId(settings.trakt.clientId)}</SettingValue>
        ) : (
          <SettingValue muted>{t('siteNotConfigured')}</SettingValue>
        )
      }
      action={
        <button
          type="button"
          className={adminButtonClass}
          onClick={() => {
            setClientId(settings.trakt.clientId ?? '')
            setClientSecret('')
            setError(null)
            setEditing(true)
          }}
        >
          {configured ? t('siteEdit') : t('siteConfigure')}
        </button>
      }
      form={
        editing ? (
          <form onSubmit={submit} noValidate className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="trakt-client-id" className="mb-1.5 block font-semibold text-[12px] text-ink-2">
                  {t('traktClientIdLabel')}
                </label>
                <Input
                  id="trakt-client-id"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  className="font-mono text-[13px]"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div>
                <label htmlFor="trakt-client-secret" className="mb-1.5 block font-semibold text-[12px] text-ink-2">
                  {t('traktClientSecretLabel')}
                </label>
                <Input
                  id="trakt-client-secret"
                  type="password"
                  value={clientSecret}
                  placeholder={configured ? t('traktClientSecretKept') : undefined}
                  onChange={(event) => setClientSecret(event.target.value)}
                  className="font-mono text-[13px]"
                  autoComplete="new-password"
                  spellCheck={false}
                />
              </div>
            </div>
            {error ? (
              <p role="alert" className="text-[12.5px] text-danger">
                {error}
              </p>
            ) : null}
            <FormActions>
              <button type="submit" className={adminButtonLightClass} disabled={!changed || save.isPending}>
                {t('save')}
              </button>
              <button
                type="button"
                className={cancelClass}
                onClick={() => {
                  setClientId(settings.trakt.clientId ?? '')
                  setClientSecret('')
                  setError(null)
                  setEditing(false)
                }}
              >
                {t('cancel')}
              </button>
              {configured ? (
                <button
                  type="button"
                  className={cn(adminButtonClass, 'ml-auto text-danger')}
                  disabled={save.isPending}
                  onClick={() => save.mutate({ trakt: null }, { onSuccess: () => setEditing(false) })}
                >
                  {t('traktRemove')}
                </button>
              ) : null}
            </FormActions>
          </form>
        ) : null
      }
    />
  )
}

function MusicTaggingRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const save = useSaveSetting()
  return (
    <SettingRow
      title={t('musicTaggingLabel')}
      titleFor="music-tagging"
      description={t('musicTaggingHint')}
      action={
        <Switch
          id="music-tagging"
          checked={settings.musicAutoTagging}
          disabled={save.isPending}
          onCheckedChange={(musicAutoTagging) => save.mutate({ musicAutoTagging })}
        />
      }
    />
  )
}

function StremioLimitRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const save = useSaveSetting()
  const current = settings.stremioLiveStreamLimit

  function change(delta: number) {
    const next = Math.max(1, Math.min(20, current + delta))
    if (next !== current) save.mutate({ stremioLiveStreamLimit: next })
  }

  const stepClass =
    'inline-flex size-[34px] items-center justify-center text-ink-2 transition-colors hover:bg-glass-hover hover:text-ink disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-3.5'

  return (
    <SettingRow
      title={t('stremioLimitTitle')}
      description={`${t('stremioLimitLabel')} · ${t('stremioLimitHint')}`}
      action={
        <div className="inline-flex shrink-0 items-center overflow-hidden rounded-[9px] border border-line bg-glass">
          <button
            type="button"
            aria-label={t('siteStremioDecrease')}
            disabled={current <= 1 || save.isPending}
            onClick={() => change(-1)}
            className={stepClass}
          >
            <Minus aria-hidden="true" />
          </button>
          <output
            aria-label={t('stremioLimitLabel')}
            className="min-w-9 border-line border-x text-center font-bold text-[14px] text-ink leading-[34px] tabular-nums"
          >
            {current}
          </output>
          <button
            type="button"
            aria-label={t('siteStremioIncrease')}
            disabled={current >= 20 || save.isPending}
            onClick={() => change(1)}
            className={stepClass}
          >
            <Plus aria-hidden="true" />
          </button>
        </div>
      }
    />
  )
}
