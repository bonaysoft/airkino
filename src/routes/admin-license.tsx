import type { EditionSummary, EditionUsageItem } from '@shared/editions'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminGlyph, GlyphTile } from '@/components/admin/admin-glyphs'
import { AdminBar, AdminMain, AdminSection, adminButtonClass, adminButtonLightClass } from '@/components/admin/admin-ui'
import { dateLocale } from '@/components/requests/request-status'
import { Input } from '@/components/ui/input'
import { useEdition } from '@/features/license/pro-gate'
import { ApiError, activateLicense, syncLicense } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

/** What Pro adds, in the order the offer lists it (admin-license.html). */
const PRO_OFFER = ['proOfferLimits', 'proOfferMembers', 'proOfferQuotas', 'proOfferVersions', 'proOfferTranslation']
/** What both editions do, never limited. */
const SHARED_FEATURES = [
  'editionShared_requests',
  'editionShared_stream',
  'editionShared_player',
  'editionShared_jellyfin',
  'editionShared_stremio',
  'editionShared_imports',
  'editionShared_subtitles',
  'editionShared_media',
]

/**
 * Admin › License (admin-license.html). Community shows the usage against each limit beside what
 * Pro unlocks and the features both editions share; Pro shows the license and the usage.
 */
export function AdminLicensePage() {
  const { t } = useTranslation()
  const edition = useEdition()
  return (
    <>
      <AdminBar title={t('navAdminLicense')} />
      <AdminMain>
        {edition.isLoading ? <p className="text-[14px] text-ink-3">{t('loading')}</p> : null}
        {edition.data?.edition === 'pro' ? <ProLicense summary={edition.data} /> : null}
        {edition.data?.edition === 'community' ? <CommunityLicense summary={edition.data} /> : null}
      </AdminMain>
    </>
  )
}

function useRefresh() {
  const queryClient = useQueryClient()
  return async () => {
    await Promise.all(
      [queryKeys.edition, queryKeys.license, queryKeys.downloaders].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    )
  }
}

/** A UTC calendar day as Charter names it, whatever the reader's time zone. */
function formatDay(value: string, language: string, t: (key: string) => string): string {
  return dayjs(value.slice(0, 10)).locale(dateLocale(language)).format(t('licenseDayFormat'))
}

function CommunityLicense({ summary }: { summary: EditionSummary }) {
  const { t } = useTranslation()
  const full = summary.usage.filter((item) => item.max !== null && item.used >= item.max).length
  return (
    <>
      <div className="grid items-stretch gap-[18px] lg:grid-cols-[minmax(0,1fr)_420px]">
        <section aria-labelledby="community-title" className="rounded-[18px] border border-line bg-ground-raise p-6">
          <h2 id="community-title" className="font-bold text-[22px] text-ink">
            {t('editionCommunity')}
          </h2>
          <p className="mt-1.5 text-[14px] text-ink-3">
            {t('editionCommunityLead', { count: summary.usage.length })}
            {full > 0 ? t('editionCommunityFull', { count: full }) : null}
          </p>
          <ul className="mt-[18px]">
            {summary.usage.map((item) => (
              <UsageRow key={item.limit} item={item} />
            ))}
          </ul>
        </section>
        <ProOffer summary={summary} />
      </div>
      <AdminSection title={t('editionShared')}>
        <ul className="flex flex-wrap gap-2">
          {SHARED_FEATURES.map((key) => (
            <li
              key={key}
              className="inline-flex h-[34px] items-center gap-[7px] rounded-[9px] bg-glass px-3 text-[13px] text-ink-2"
            >
              <AdminGlyph name="check" className="size-3.5 text-ready" />
              {t(key)}
            </li>
          ))}
        </ul>
      </AdminSection>
    </>
  )
}

/** One limit's usage (common.css `.ur`): amber once it is full. */
function UsageRow({ item }: { item: EditionUsageItem }) {
  const { t } = useTranslation()
  const max = item.max ?? item.used
  const isFull = item.max !== null && item.used >= item.max
  return (
    <li
      className="grid grid-cols-[96px_1fr_56px] items-center gap-x-4 gap-y-1.5 border-line border-t py-3.5 sm:grid-cols-[120px_1fr_70px]"
      data-full={isFull || undefined}
    >
      <span className="text-[14px] text-ink">{t(`editionLimit_${item.limit}`)}</span>
      <span className="h-1.5 rounded-[3px] bg-glass">
        <i
          className={cn('block h-full rounded-[3px]', isFull ? 'bg-in-flight' : 'bg-ink-2')}
          style={{ width: `${max > 0 ? Math.min(100, (item.used / max) * 100) : 0}%` }}
        />
      </span>
      <b className={cn('text-right text-[14px] tabular-nums', isFull ? 'text-in-flight' : 'text-ink')}>
        {item.max === null ? item.used : `${item.used} / ${item.max}`}
      </b>
      {item.names.length > 0 || item.limit === 'indexers' ? (
        <small className="col-span-2 col-start-2 text-[12px] text-ink-3">
          {[item.names.join(t('listSeparator')), item.limit === 'indexers' ? t('editionKnabenNotCounted') : null]
            .filter(Boolean)
            .join(' ')}
        </small>
      ) : null}
    </li>
  )
}

/** What Pro unlocks, with buying it or entering a license code (common.css `.offer`). */
function ProOffer({ summary }: { summary: EditionSummary }) {
  const { t } = useTranslation()
  const [entering, setEntering] = useState(!summary.proPurchaseUrl)
  return (
    <section
      aria-labelledby="pro-title"
      className="flex flex-col gap-4 rounded-[18px] border border-[color-mix(in_srgb,var(--brand)_22%,transparent)] bg-[radial-gradient(120%_80%_at_100%_0%,color-mix(in_srgb,var(--brand)_10%,transparent),color-mix(in_srgb,var(--brand)_2%,transparent)_60%)] p-[26px]"
    >
      <div>
        <h2 id="pro-title" className="font-bold text-[24px] text-ink">
          Airkino Pro
        </h2>
        <p className="mt-1 text-[14px] text-ink-2">{t('proOfferLead')}</p>
      </div>
      <ul className="flex flex-col gap-2.5">
        {PRO_OFFER.map((key) => (
          <li key={key} className="flex gap-2.5 text-[14px] text-ink leading-normal">
            <AdminGlyph name="check" className="mt-0.5 text-ready" />
            <span>{t(key)}</span>
          </li>
        ))}
        <li className="flex gap-2.5 text-[14px] text-ink leading-normal">
          <AdminGlyph name="check" className="mt-0.5 text-ready" />
          <span>
            {t('proOfferHosted')}
            <small className="block text-[13px] text-ink-3">{t('proOfferHostedHint')}</small>
          </span>
        </li>
      </ul>
      <div className="mt-auto flex flex-col gap-2.5">
        {!summary.licensing ? (
          <p className="text-[13px] text-ink-3">{t('licenseNoCharter')}</p>
        ) : entering ? (
          <LicenseCodeForm onCancel={summary.proPurchaseUrl ? () => setEntering(false) : undefined} />
        ) : (
          <>
            <a
              href={summary.proPurchaseUrl ?? undefined}
              target="_blank"
              rel="noreferrer"
              className={cn(adminButtonLightClass, 'h-[46px] justify-center text-[16px]')}
            >
              {t('proBuy')}
            </a>
            <button
              type="button"
              className="text-center text-[13px] text-ink-2 hover:text-ink"
              onClick={() => setEntering(true)}
            >
              {t('proHaveCode')}
            </button>
          </>
        )}
      </div>
    </section>
  )
}

function LicenseCodeForm({ onCancel }: { onCancel?: () => void }) {
  const { t } = useTranslation()
  const refresh = useRefresh()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const activate = useMutation({
    mutationFn: activateLicense,
    onSuccess: async () => {
      await refresh()
      toast.success(t('licenseActivated'))
    },
    onError: (failure) => {
      const type = failure instanceof ApiError ? failure.problemType : undefined
      setError(
        type === 'invalid-license-code'
          ? t('licenseCodeInvalid')
          : type === 'license-code-used'
            ? t('licenseCodeUsed')
            : t('licenseActivateFailed'),
      )
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (code.trim().length < 4) {
      setError(t('licenseCodeInvalid'))
      return
    }
    setError(null)
    activate.mutate(code.trim())
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          aria-label={t('licenseCode')}
          placeholder={t('licenseCodePlaceholder')}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          aria-invalid={error ? true : undefined}
          className="min-w-0 flex-1 font-mono tracking-[0.06em]"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className={cn(adminButtonLightClass, 'h-9')} disabled={activate.isPending}>
          {t('licenseActivate')}
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}
      {onCancel ? (
        <button type="button" className="self-start text-[13px] text-ink-3 hover:text-ink" onClick={onCancel}>
          {t('cancel')}
        </button>
      ) : null}
    </form>
  )
}

function ProLicense({ summary }: { summary: EditionSummary }) {
  const { t, i18n } = useTranslation()
  const refresh = useRefresh()
  const sync = useMutation({
    mutationFn: syncLicense,
    onSuccess: async () => {
      await refresh()
      toast.success(t('licenseSynced'))
    },
    onError: () => toast.error(t('licenseSyncFailed')),
  })
  const license = summary.license
  const includedUntil = summary.hostedDownload.includedUntil
  const details: Array<[string, string | null, boolean?]> = [
    ['licenseHolder', license?.holder ?? null],
    ['licenseGrantedAt', license?.grantedAt ? formatDay(license.grantedAt, i18n.language, t) : null],
    ['licenseCode', license?.codeHint ?? null, true],
    ['licenseLastSync', license?.syncedAt ? dayjs(license.syncedAt).locale(dateLocale(i18n.language)).fromNow() : null],
  ]
  return (
    <>
      <section aria-labelledby="pro-title" className="rounded-2xl border border-line bg-ground-raise p-[26px]">
        <div className="flex flex-wrap items-center gap-3.5">
          <GlyphTile name="key" />
          <div className="min-w-0 flex-1">
            <h2 id="pro-title" className="font-bold text-[24px] text-ink">
              Airkino Pro
            </h2>
            <p className="mt-1 text-[14px] text-ink-3">
              {[
                t('proLicenseLead'),
                includedUntil ? t('proHostedUntil', { date: formatDay(includedUntil, i18n.language, t) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <button type="button" className={adminButtonClass} disabled={sync.isPending} onClick={() => sync.mutate()}>
            <AdminGlyph name="refresh" />
            {t('licenseSyncNow')}
          </button>
        </div>
        <dl className="mt-[18px] grid grid-cols-2 border-line border-t md:grid-cols-4">
          {details.map(([key, value, mono]) => (
            <div key={key} className="py-4">
              <dt className="text-[12px] text-ink-3">{t(key)}</dt>
              <dd className={cn('mt-1 font-semibold text-[15px] text-ink', mono && 'font-mono text-[14px]')}>
                {value ?? '—'}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <AdminSection title={t('editionUsage')}>
        <ul className="grid grid-cols-2 gap-3.5 md:grid-cols-3 xl:grid-cols-6">
          {summary.usage.map((item) => (
            <li key={item.limit} className="rounded-[14px] border border-line bg-ground-raise p-4">
              <span className="text-[13px] text-ink-3">{t(`editionLimit_${item.limit}`)}</span>
              <b className="mt-1.5 block font-bold text-[24px] text-ink tabular-nums">{item.used}</b>
              <span className="text-[12px] text-ink-3">{item.names.join(t('listSeparator'))}</span>
            </li>
          ))}
        </ul>
      </AdminSection>
    </>
  )
}
