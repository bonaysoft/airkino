import type { EditionSummary, EditionUsageItem } from '@shared/editions'
import type { InstanceSettings, InstanceSettingsPatch } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { Globe, Settings2, Star } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminGlyph } from '@/components/admin/admin-glyphs'
import { AdminBar, AdminMain, adminButtonClass, adminButtonLightClass, DotLabel } from '@/components/admin/admin-ui'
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
 * Admin › Site: merges the former Instance and License pages into one surface — the site's
 * edition & cloud passport on top, followed by a two-column bento for site services (origin, mail)
 * and integrations & playback (Trakt, music tags, Stremio concurrency).
 */
export function AdminSitePage() {
  const { t } = useTranslation()
  const edition = useEdition()
  const settings = useQuery({ queryKey: queryKeys.instanceSettings, queryFn: getInstanceSettings })
  const hostname = siteHostname(settings.data?.site.origin)
  const loading = edition.isLoading && settings.isLoading

  return (
    <>
      <AdminBar title={t('navAdminSite')} />
      <AdminMain>
        {loading ? <p className="text-[14px] text-ink-3">{t('loading')}</p> : null}
        {edition.data ? (
          <div id="license">
            {edition.data.edition === 'pro' ? (
              <ProPassport summary={edition.data} hostname={hostname} />
            ) : (
              <CommunityHero summary={edition.data} hostname={hostname} />
            )}
          </div>
        ) : null}
        {settings.data ? <SettingsBento settings={settings.data} /> : null}
      </AdminMain>
    </>
  )
}

function siteHostname(origin: string | null | undefined): string {
  if (!origin) return 'Airkino'
  try {
    return new URL(origin).host || 'Airkino'
  } catch {
    return origin
  }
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

/** Pro passport hero: site hostname + PRO crest, cloud account, and unlimited live usage. */
function ProPassport({ summary, hostname }: { summary: EditionSummary; hostname: string }) {
  const { t, i18n } = useTranslation()
  const sync = useLicenseSync()
  const account = summary.account
  const { claim, clearClaim, start } = useCloudClaim(Boolean(account))
  const synced = summary.license?.syncedAt
    ? t('licenseSyncedAt', { time: dayjs(summary.license.syncedAt).locale(dateLocale(i18n.language)).fromNow() })
    : null

  return (
    <section aria-labelledby="site-edition-title" className="site-pro-passport overflow-hidden rounded-[18px]">
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2
              id="site-edition-title"
              className="site-pro-host font-bold text-[24px] leading-tight tracking-[-0.025em]"
            >
              {hostname}
            </h2>
            <ProCrest />
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-ink-3">
            {account ? (
              <span>
                {t('cloudAccount')} <strong className="font-semibold text-ink-2">{account.name}</strong>
              </span>
            ) : (
              <span>{t('cloudAccountNotConnected')}</span>
            )}
            <span aria-hidden="true">·</span>
            <span>{t('siteProUnlocked')}</span>
            {synced ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{synced}</span>
              </>
            ) : null}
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
        <div className="pb-4">
          <PendingClaim claim={claim} onRestart={clearClaim} />
        </div>
      ) : null}

      <ul className="grid grid-cols-2 border-[color-mix(in_srgb,var(--pro)_14%,transparent)] border-t bg-[color-mix(in_srgb,var(--ground)_42%,transparent)] sm:grid-cols-3 lg:grid-cols-6">
        {summary.usage.map((item, index) => (
          <li
            key={item.limit}
            className={cn(
              'px-4 py-4',
              index > 0 && 'border-[color-mix(in_srgb,var(--pro)_10%,transparent)] lg:border-l',
              index >= 2 && 'border-[color-mix(in_srgb,var(--pro)_10%,transparent)] border-t sm:border-t-0',
              index >= 3 && 'sm:border-[color-mix(in_srgb,var(--pro)_10%,transparent)] sm:border-t lg:border-t-0',
            )}
          >
            <span className="block font-medium text-[11.5px] text-ink-3">{t(`editionLimit_${item.limit}`)}</span>
            <div className="mt-1.5 flex items-baseline gap-1">
              <b className="font-bold text-[24px] text-ink leading-none tracking-[-0.025em] tabular-nums">
                {item.used}
              </b>
              <span className="font-semibold text-[12px] text-pro/75" aria-hidden="true">
                / ∞
              </span>
            </div>
            <span className="mt-1.5 block truncate text-[11px] text-ink-3">
              {item.names.length > 0
                ? item.names.join(t('listSeparator'))
                : item.limit === 'indexers'
                  ? t('editionKnabenNotCounted')
                  : '—'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Community hero: site status & usage meters on the left, warm-gold Pro upgrade card on the right. */
function CommunityHero({ summary, hostname }: { summary: EditionSummary; hostname: string }) {
  const { t } = useTranslation()
  const sync = useLicenseSync()
  const account = summary.account
  const { claim, clearClaim, start } = useCloudClaim(Boolean(account))
  const full = summary.usage.filter((item) => item.max !== null && item.used >= item.max).length

  return (
    <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_312px]">
      <section
        aria-labelledby="site-edition-title"
        className="flex flex-col overflow-hidden rounded-2xl border border-line bg-ground-raise"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-line border-b px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="site-edition-title" className="font-bold text-[17px] text-ink tracking-[-0.015em]">
                {hostname}
              </h2>
              <span className="inline-flex h-5 items-center rounded-md bg-glass px-2 font-semibold text-[11px] text-ink-2">
                {t('editionCommunity')}
              </span>
            </div>
            <p className="mt-0.5 text-[12.5px] text-ink-3">
              {account ? (
                <>
                  {t('cloudAccount')} <strong className="font-semibold text-ink-2">{account.name}</strong> ·{' '}
                  {t('editionCommunityLead', { count: summary.usage.length })}
                  {full > 0 ? t('editionCommunityFull', { count: full }) : null}
                </>
              ) : (
                <>
                  {t('cloudAccountNotConnected')} · {t('cloudAccountLead')}
                </>
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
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

        {claim && !account ? <PendingClaim claim={claim} onRestart={clearClaim} /> : null}

        <ul className="flex-1 px-5 py-2.5">
          {summary.usage.map((item) => (
            <UsageRow key={item.limit} item={item} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="pro-offer-title" className="site-pro-offer flex flex-col gap-3.5 rounded-2xl p-5">
        <div>
          <ProCrest />
          <h2 id="pro-offer-title" className="mt-2.5 font-bold text-[18px] text-ink tracking-[-0.02em]">
            {t('siteProOfferTitle')}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-ink-3">{t('proOfferLead')}</p>
        </div>
        <ul className="flex flex-col gap-2">
          {PRO_OFFER.map((key) => (
            <li key={key} className="flex items-start gap-2 text-[13px] text-ink-2 leading-snug">
              <AdminGlyph name="check" className="mt-0.5 shrink-0 text-pro" />
              <span>{t(key)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-auto flex flex-col gap-2 pt-2">
          <a
            href={summary.proPurchaseUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 w-full items-center justify-center rounded-[10px] bg-pro px-4 font-bold text-[14px] text-pro-ink transition-opacity hover:opacity-92"
          >
            {t('proBuy')}
          </a>
          <p className="text-center text-[11.5px] text-ink-3">{t('proBuyHint')}</p>
          <button
            type="button"
            className="text-center text-[12px] text-ink-2 transition-colors hover:text-ink disabled:opacity-40"
            disabled={sync.isPending}
            onClick={() => sync.mutate()}
          >
            {t('proBoughtSync')}
          </button>
        </div>
      </section>
    </div>
  )
}

function UsageRow({ item }: { item: EditionUsageItem }) {
  const { t } = useTranslation()
  const max = item.max ?? item.used
  const isFull = item.max !== null && item.used >= item.max
  return (
    <li
      className="grid grid-cols-[84px_1fr_52px] items-center gap-x-3.5 gap-y-1 border-line border-t py-2.5 first:border-t-0 sm:grid-cols-[100px_1fr_60px]"
      data-full={isFull || undefined}
    >
      <span className="text-[13.5px] text-ink">{t(`editionLimit_${item.limit}`)}</span>
      <span className="h-1.5 overflow-hidden rounded-[3px] bg-glass">
        <i
          className={cn('block h-full rounded-[3px]', isFull ? 'bg-pro' : 'bg-ink-2')}
          style={{ width: `${max > 0 ? Math.min(100, (item.used / max) * 100) : 0}%` }}
        />
      </span>
      <b className={cn('text-right text-[13px] tabular-nums', isFull ? 'text-pro' : 'text-ink-2')}>
        {item.max === null ? item.used : `${item.used} / ${item.max}`}
      </b>
      {item.names.length > 0 || item.limit === 'indexers' ? (
        <small className="col-span-2 col-start-2 text-[11.5px] text-ink-3">
          {[item.names.join(t('listSeparator')), item.limit === 'indexers' ? t('editionKnabenNotCounted') : null]
            .filter(Boolean)
            .join(' ')}
        </small>
      ) : null}
    </li>
  )
}

/** Two-column bento below the hero: Site services (left) and Integrations & playback (right). */
function SettingsBento({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  return (
    <div className="mt-4 grid items-stretch gap-4 lg:grid-cols-2">
      <section
        aria-labelledby="site-services-heading"
        className="flex flex-col overflow-hidden rounded-2xl border border-line bg-ground-raise"
      >
        <div className="flex items-center gap-2 border-line border-b px-5 py-3 text-ink-3">
          <Globe className="size-3.5" aria-hidden="true" />
          <h3 id="site-services-heading" className="font-bold text-[12px] tracking-[0.04em]">
            {t('siteServicesTitle')}
          </h3>
        </div>
        <SiteOriginRow key={settings.site.origin ?? ''} settings={settings} />
        <MailRow key={settings.mail.from ?? ''} settings={settings} />
      </section>

      <section
        aria-labelledby="site-integrations-heading"
        className="flex flex-col overflow-hidden rounded-2xl border border-line bg-ground-raise"
      >
        <div className="flex items-center gap-2 border-line border-b px-5 py-3 text-ink-3">
          <Settings2 className="size-3.5" aria-hidden="true" />
          <h3 id="site-integrations-heading" className="font-bold text-[12px] tracking-[0.04em]">
            {t('siteIntegrationsTitle')}
          </h3>
        </div>
        <TraktRow key={`${settings.trakt.clientId}:${settings.trakt.configured}`} settings={settings} />
        <MusicTaggingRow settings={settings} />
        <StremioLimitRow settings={settings} />
      </section>
    </div>
  )
}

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
    save.mutate(
      { siteOrigin: origin.trim() },
      {
        onSuccess: () => setEditing(false),
      },
    )
  }

  return (
    <div className="flex flex-1 flex-col justify-center gap-2 px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-[14px] text-ink">{t('siteOriginLabel')}</span>
          {fromEnvironment ? (
            <span className="inline-flex h-5 items-center rounded-md bg-glass px-2 font-semibold text-[11px] text-ink-3">
              {t('siteEnvManaged')}
            </span>
          ) : null}
        </div>
        {!fromEnvironment && !editing ? (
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
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2">
          <label htmlFor="site-origin" className="sr-only">
            {t('siteOriginLabel')}
          </label>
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
          {current ? <p className="text-[12px] text-in-flight">{t('siteOriginPasskeyWarning')}</p> : null}
          <div className="flex items-center gap-2 pt-0.5">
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
                className="px-2 font-semibold text-[12.5px] text-ink-3 hover:text-ink"
                onClick={() => {
                  setOrigin(current)
                  setError(null)
                  setEditing(false)
                }}
              >
                {t('cancel')}
              </button>
            ) : null}
          </div>
        </form>
      ) : (
        <>
          <div className="inline-flex max-w-full self-start items-center truncate rounded-lg bg-glass px-2.5 py-1.5 font-mono text-[12.5px] text-ink-2">
            {current || t('siteNotConfigured')}
          </div>
          <p className="text-[12px] text-ink-3">
            {fromEnvironment ? t('siteOriginFromEnvironment') : current ? t('siteOriginLead') : t('siteOriginUnknown')}
          </p>
        </>
      )}
    </div>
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
    save.mutate(
      { mailFrom: from.trim() || null },
      {
        onSuccess: () => setEditing(false),
      },
    )
  }

  return (
    <div className="flex flex-1 flex-col justify-center gap-2 border-line border-t px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[14px] text-ink">{t('mailFromLabel')}</span>
          {!settings.mail.available ? (
            <DotLabel tone="warn">{t('siteMailUnavailableShort')}</DotLabel>
          ) : current ? (
            <DotLabel tone="ok">{t('siteMailReady')}</DotLabel>
          ) : null}
        </div>
        {!editing ? (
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
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2">
          <label htmlFor="mail-from" className="sr-only">
            {t('mailFromLabel')}
          </label>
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
          <p className="text-[12px] text-ink-3">{settings.mail.available ? t('mailFromHint') : t('mailUnavailable')}</p>
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="submit"
              className={adminButtonLightClass}
              disabled={from.trim() === current || save.isPending}
            >
              {t('save')}
            </button>
            <button
              type="button"
              className="px-2 font-semibold text-[12.5px] text-ink-3 hover:text-ink"
              onClick={() => {
                setFrom(current)
                setError(null)
                setEditing(false)
              }}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="inline-flex max-w-full self-start items-center truncate rounded-lg bg-glass px-2.5 py-1.5 font-mono text-[12.5px] text-ink-2">
            {current || t('siteNotConfigured')}
          </div>
          <p className="text-[12px] text-ink-3">{settings.mail.available ? t('mailLead') : t('mailUnavailable')}</p>
        </>
      )}
    </div>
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
    <div className="flex flex-col gap-2 px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[14px] text-ink">{t('traktTitle')}</span>
          {configured ? <DotLabel tone="ok">{t('siteTraktConfigured')}</DotLabel> : null}
        </div>
        {!editing ? (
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
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2.5">
          <div>
            <label htmlFor="trakt-client-id" className="mb-1 block font-semibold text-[12px] text-ink-2">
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
            <label htmlFor="trakt-client-secret" className="mb-1 block font-semibold text-[12px] text-ink-2">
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
          {error ? (
            <p role="alert" className="text-[12.5px] text-danger">
              {error}
            </p>
          ) : null}
          <p className="text-[12px] text-ink-3">{t('traktLead')}</p>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button type="submit" className={adminButtonLightClass} disabled={!changed || save.isPending}>
              {t('save')}
            </button>
            {configured ? (
              <button
                type="button"
                className={cn(adminButtonClass, 'text-danger')}
                disabled={save.isPending}
                onClick={() =>
                  save.mutate(
                    { trakt: null },
                    {
                      onSuccess: () => setEditing(false),
                    },
                  )
                }
              >
                {t('traktRemove')}
              </button>
            ) : null}
            <button
              type="button"
              className="px-2 font-semibold text-[12.5px] text-ink-3 hover:text-ink"
              onClick={() => {
                setClientId(settings.trakt.clientId ?? '')
                setClientSecret('')
                setError(null)
                setEditing(false)
              }}
            >
              {t('cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="inline-flex max-w-full self-start items-center truncate rounded-lg bg-glass px-2.5 py-1.5 font-mono text-[12.5px] text-ink-2">
            {configured && settings.trakt.clientId
              ? `${t('traktClientIdLabel')} · ${maskClientId(settings.trakt.clientId)}`
              : t('siteNotConfigured')}
          </div>
          <p className="text-[12px] text-ink-3">{t('traktLead')}</p>
        </>
      )}
    </div>
  )
}

function MusicTaggingRow({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const save = useSaveSetting()
  return (
    <div className="flex items-center justify-between gap-4 border-line border-t px-5 py-4">
      <div className="min-w-0">
        <label htmlFor="music-tagging" className="font-semibold text-[14px] text-ink">
          {t('musicTaggingLabel')}
        </label>
        <p className="mt-0.5 text-[12px] text-ink-3">{t('musicTaggingHint')}</p>
      </div>
      <Switch
        id="music-tagging"
        checked={settings.musicAutoTagging}
        disabled={save.isPending}
        onCheckedChange={(musicAutoTagging) => save.mutate({ musicAutoTagging })}
      />
    </div>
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

  return (
    <div className="flex items-center justify-between gap-4 border-line border-t px-5 py-4">
      <div className="min-w-0">
        <span className="font-semibold text-[14px] text-ink">{t('stremioLimitTitle')}</span>
        <p className="mt-0.5 text-[12px] text-ink-3">
          {t('stremioLimitLabel')} · {t('stremioLimitHint')}
        </p>
      </div>
      <div className="inline-flex shrink-0 items-center overflow-hidden rounded-lg bg-glass">
        <button
          type="button"
          aria-label={t('siteStremioDecrease')}
          disabled={current <= 1 || save.isPending}
          onClick={() => change(-1)}
          className="inline-flex size-8 items-center justify-center text-[15px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-40"
        >
          −
        </button>
        <output
          aria-label={t('stremioLimitLabel')}
          className="min-w-8 text-center font-bold text-[13px] text-ink tabular-nums"
        >
          {current}
        </output>
        <button
          type="button"
          aria-label={t('siteStremioIncrease')}
          disabled={current >= 20 || save.isPending}
          onClick={() => change(1)}
          className="inline-flex size-8 items-center justify-center text-[15px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  )
}
