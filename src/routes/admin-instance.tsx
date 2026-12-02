import type { InstanceSettings, InstanceSettingsPatch } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AdminBar, AdminMain, AdminSection, adminButtonClass, adminCardClass } from '@/components/admin/admin-ui'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ApiError, getInstanceSettings, updateInstanceSettings } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/**
 * Admin › Instance: what an administrator keeps for the whole instance — the site address, the
 * mail sender, the Trakt app, music tags and the Stremio stream limit. Each section saves alone.
 */
export function AdminInstancePage() {
  const { t } = useTranslation()
  const settings = useQuery({ queryKey: queryKeys.instanceSettings, queryFn: getInstanceSettings })
  const data = settings.data
  return (
    <>
      <AdminBar title={t('navAdminInstance')} />
      <AdminMain>
        {data ? (
          <>
            <AdminSection title={t('siteOriginTitle')} summary={t('siteOriginLead')}>
              <SiteOriginForm key={data.site.origin ?? ''} settings={data} />
            </AdminSection>
            <AdminSection title={t('mailTitle')} summary={t('mailLead')}>
              <MailForm key={data.mail.from ?? ''} settings={data} />
            </AdminSection>
            <AdminSection title={t('traktTitle')} summary={t('traktLead')}>
              <TraktForm key={`${data.trakt.clientId}:${data.trakt.configured}`} settings={data} />
            </AdminSection>
            <AdminSection title={t('musicTaggingTitle')}>
              <MusicTagging settings={data} />
            </AdminSection>
            <AdminSection title={t('stremioLimitTitle')}>
              <StremioLimitForm key={data.stremioLiveStreamLimit} settings={data} />
            </AdminSection>
          </>
        ) : (
          <p className="text-[14px] text-ink-3">{t('loading')}</p>
        )}
      </AdminMain>
    </>
  )
}

/** Saves a patch; a 422 is shown under the field as `invalidMessage`, anything else as a toast. */
function useSave(onInvalid?: () => void) {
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

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold text-[13px] text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

function SiteOriginForm({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const current = settings.site.origin ?? ''
  const [origin, setOrigin] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const fromEnvironment = settings.site.source === 'environment'
  const save = useSave(() => setError(t('siteOriginInvalid')))
  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    save.mutate({ siteOrigin: origin.trim() })
  }
  return (
    <form onSubmit={submit} noValidate className={adminCardClass}>
      <Field
        id="site-origin"
        label={t('siteOriginLabel')}
        error={error}
        hint={
          fromEnvironment
            ? t('siteOriginFromEnvironment')
            : current
              ? t('siteOriginPasskeyWarning')
              : t('siteOriginUnknown')
        }
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="site-origin"
            type="url"
            inputMode="url"
            placeholder={t('siteOriginPlaceholder')}
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
            readOnly={fromEnvironment}
            aria-invalid={error ? true : undefined}
            aria-describedby="site-origin-hint"
            className="min-w-0 flex-1 font-mono"
            autoComplete="off"
            spellCheck={false}
          />
          {fromEnvironment ? null : (
            <button
              type="submit"
              className={adminButtonClass}
              disabled={origin.trim() === current || !origin.trim() || save.isPending}
            >
              {t('save')}
            </button>
          )}
        </div>
      </Field>
    </form>
  )
}

function MailForm({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const current = settings.mail.from ?? ''
  const [from, setFrom] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const save = useSave(() => setError(t('mailFromInvalid')))
  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    save.mutate({ mailFrom: from.trim() || null })
  }
  return (
    <form onSubmit={submit} noValidate className={adminCardClass}>
      <Field
        id="mail-from"
        label={t('mailFromLabel')}
        error={error}
        hint={settings.mail.available ? t('mailFromHint') : t('mailUnavailable')}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="mail-from"
            type="email"
            inputMode="email"
            placeholder={t('mailFromPlaceholder')}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby="mail-from-hint"
            className="min-w-0 flex-1 font-mono"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className={adminButtonClass} disabled={from.trim() === current || save.isPending}>
            {t('save')}
          </button>
        </div>
      </Field>
    </form>
  )
}

function TraktForm({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const [clientId, setClientId] = useState(settings.trakt.clientId ?? '')
  const [clientSecret, setClientSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useSave(() => setError(t('traktIncomplete')))
  const configured = settings.trakt.configured
  function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (!clientId.trim() || (!configured && !clientSecret.trim())) {
      setError(t('traktIncomplete'))
      return
    }
    save.mutate({
      trakt: { clientId: clientId.trim(), ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}) },
    })
  }
  const changed = clientId.trim() !== (settings.trakt.clientId ?? '') || clientSecret.trim() !== ''
  return (
    <form onSubmit={submit} noValidate className={`${adminCardClass} flex flex-col gap-4`}>
      <Field id="trakt-client-id" label={t('traktClientIdLabel')}>
        <Input
          id="trakt-client-id"
          value={clientId}
          onChange={(event) => setClientId(event.target.value)}
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      <Field id="trakt-client-secret" label={t('traktClientSecretLabel')} error={error}>
        <Input
          id="trakt-client-secret"
          type="password"
          value={clientSecret}
          placeholder={configured ? t('traktClientSecretKept') : undefined}
          onChange={(event) => setClientSecret(event.target.value)}
          className="font-mono"
          autoComplete="new-password"
          spellCheck={false}
        />
      </Field>
      <div className="flex gap-2">
        <button type="submit" className={adminButtonClass} disabled={!changed || save.isPending}>
          {t('save')}
        </button>
        {configured ? (
          <button
            type="button"
            className={adminButtonClass}
            disabled={save.isPending}
            onClick={() => save.mutate({ trakt: null })}
          >
            {t('traktRemove')}
          </button>
        ) : null}
      </div>
    </form>
  )
}

function MusicTagging({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const save = useSave()
  return (
    <div className={`${adminCardClass} flex items-start justify-between gap-4`}>
      <div>
        <label htmlFor="music-tagging" className="font-semibold text-[13px] text-ink">
          {t('musicTaggingLabel')}
        </label>
        <p className="mt-1 text-[13px] text-ink-3">{t('musicTaggingHint')}</p>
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

function StremioLimitForm({ settings }: { settings: InstanceSettings }) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(String(settings.stremioLiveStreamLimit))
  const save = useSave()
  const value = Number(limit)
  const valid = Number.isInteger(value) && value >= 1 && value <= 20
  function submit(event: FormEvent) {
    event.preventDefault()
    if (valid) save.mutate({ stremioLiveStreamLimit: value })
  }
  return (
    <form onSubmit={submit} noValidate className={adminCardClass}>
      <Field id="stremio-limit" label={t('stremioLimitLabel')} hint={t('stremioLimitHint')}>
        <div className="flex gap-2">
          <Input
            id="stremio-limit"
            type="number"
            min={1}
            max={20}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
            aria-invalid={valid ? undefined : true}
            aria-describedby="stremio-limit-hint"
            className="w-24"
          />
          <button
            type="submit"
            className={adminButtonClass}
            disabled={!valid || value === settings.stremioLiveStreamLimit || save.isPending}
          >
            {t('save')}
          </button>
        </div>
      </Field>
    </form>
  )
}
