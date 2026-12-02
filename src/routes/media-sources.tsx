import type {
  AppRuntimeConfig,
  MediaSourceKind,
  MediaSourceMode,
  MetadataAddon,
  MetadataAddonId,
  MetadataLanguage,
  MetadataPreferences,
  MetadataPreferencesPatch,
  MetadataRefreshInterval,
  MetadataSample,
  MetadataSampleProvider,
} from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Award, BookOpen, Film, Image as ImageIcon, LoaderCircle, Music, RefreshCw, Sparkles, Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  AdminBar,
  AdminMain,
  AdminSection,
  adminButtonClass,
  adminCardClass,
  DotLabel,
} from '@/components/admin/admin-ui'
import { dateLocale } from '@/components/requests/request-status'
import { Segments } from '@/components/title/films-chrome'
import { Switch } from '@/components/ui/switch'
import { useAppRuntimeConfig, useMediaSources } from '@/hooks/use-admin-queries'
import { getTmdbLanguage } from '@/i18n'
import {
  createMediaSource,
  getMediaSource,
  getMetadataPreferences,
  listMetadataAddons,
  readMetadataSample,
  refreshMetadataNow,
  updateMediaSource,
  updateMetadataAddon,
  updateMetadataPreferences,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { SubtitlesTab } from './media-sources-subtitles'

type Tab = 'sources' | 'subtitles' | 'preferences'

const PRIMARY_SOURCES: Array<{ kind: MediaSourceKind; name: string; icon: ReactNode }> = [
  { kind: 'tmdb', name: 'TMDB', icon: <Film /> },
  { kind: 'musicbrainz', name: 'MusicBrainz', icon: <Music /> },
  { kind: 'openlibrary', name: 'Open Library', icon: <BookOpen /> },
]

const ADDONS: Array<{ id: MetadataAddonId; name: string; icon: ReactNode }> = [
  { id: 'omdb', name: 'OMDb', icon: <Star /> },
  { id: 'fanart', name: 'fanart.tv', icon: <ImageIcon /> },
  { id: 'mdblist', name: 'MDBList', icon: <Award /> },
  { id: 'bangumi', name: 'Bangumi', icon: <Sparkles /> },
]

const inputClass =
  'h-9 w-full min-w-0 rounded-[9px] border border-line bg-ground px-3 font-medium text-[14px] text-ink outline-none placeholder:text-ink-3 focus-visible:border-ink-3'

/** Admin › Metadata (admin-sources.html): the Sources, Subtitles and Preferences tabs. */
export function MediaSourcesPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const param = params.get('tab')
  const tab: Tab = param === 'pref' ? 'preferences' : param === 'subs' ? 'subtitles' : 'sources'
  return (
    <>
      <AdminBar
        title={t('navAdminMetadata')}
        tabs={[
          { label: t('metadataTabSources'), to: '/admin/media-sources', current: tab === 'sources' },
          { label: t('metadataTabSubtitles'), to: '/admin/media-sources?tab=subs', current: tab === 'subtitles' },
          { label: t('metadataTabPreferences'), to: '/admin/media-sources?tab=pref', current: tab === 'preferences' },
        ]}
      />
      <AdminMain>
        {tab === 'sources' ? <SourcesTab /> : tab === 'subtitles' ? <SubtitlesTab /> : <PreferencesTab />}
      </AdminMain>
    </>
  )
}

function SourcesTab() {
  const { t } = useTranslation()
  const runtime = useAppRuntimeConfig()
  const addons = useQuery({
    queryKey: queryKeys.metadata.addons,
    queryFn: async () => (await listMetadataAddons()).items,
  })
  return (
    <>
      <AdminSection title={t('metadataSources')}>
        <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {PRIMARY_SOURCES.map((source) => (
            <PrimarySourceCard key={source.kind} {...source} config={runtime.data} />
          ))}
        </div>
      </AdminSection>
      <AdminSection title={t('metadataAddons')} summary={t('metadataAddonsSummary')}>
        <div className="grid gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {ADDONS.map((addon) => (
            <AddonCard key={addon.id} {...addon} addon={addons.data?.find((item) => item.id === addon.id)} />
          ))}
        </div>
      </AdminSection>
    </>
  )
}

function SourceCardShell({
  icon,
  name,
  description,
  children,
}: {
  icon: ReactNode
  name: string
  description: string
  children: ReactNode
}) {
  return (
    <article className={cn(adminCardClass, 'flex min-w-0 flex-col gap-3.5')} aria-label={name}>
      <div className="flex items-center gap-3">
        <span className="grid size-11 flex-none place-items-center rounded-xl bg-glass-hover [&_svg]:size-[22px]">
          {icon}
        </span>
        <div className="min-w-0">
          <b className="block font-bold text-[17px] text-ink">{name}</b>
          <small className="mt-0.5 block text-[12px] text-ink-3">{description}</small>
        </div>
      </div>
      {children}
    </article>
  )
}

function useSample(provider: MetadataSampleProvider, enabled = true) {
  const { i18n } = useTranslation()
  const language = getTmdbLanguage(i18n.language)
  return useQuery({
    queryKey: [...queryKeys.metadata.sample(provider), language],
    queryFn: () => readMetadataSample(provider, language),
    enabled,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  })
}

function PrimarySourceCard({
  kind,
  name,
  icon,
  config,
}: {
  kind: MediaSourceKind
  name: string
  icon: ReactNode
  config: AppRuntimeConfig | undefined
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const sources = useMediaSources()
  const record = sources.data?.find((item) => item.kind === kind && item.enabled)
  const details = useQuery({
    queryKey: [...queryKeys.mediaSources, record?.id],
    queryFn: () => getMediaSource(record?.id ?? ''),
    enabled: kind === 'tmdb' && Boolean(record),
  })
  const sample = useSample(kind)
  const mode = config?.[kind].mode
  const storedKey = details.data?.credentials.apiKey ?? ''
  const [draftKey, setDraftKey] = useState<string | null>(null)

  const save = useMutation({
    mutationFn: async (input: { mode: MediaSourceMode; apiKey?: string }) => {
      const credentials: Record<string, string> = input.apiKey === undefined ? {} : { apiKey: input.apiKey }
      if (record) {
        return updateMediaSource(record.id, {
          kind,
          mode: input.mode,
          credentials,
          options: { mode: input.mode },
          enabled: true,
        })
      }
      return createMediaSource({
        kind,
        description: name,
        mode: input.mode,
        credentials,
        options: { mode: input.mode },
        enabled: true,
      })
    },
    onSuccess: async () => {
      setDraftKey(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.mediaSources }),
        queryClient.invalidateQueries({ queryKey: queryKeys.appConfig }),
      ])
      await queryClient.resetQueries({ queryKey: queryKeys.metadata.sample(kind) })
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('metadataSaveFailed')),
  })

  const commitKey = () => {
    if (draftKey === null || draftKey.trim() === storedKey || !mode) return
    save.mutate({ mode, apiKey: draftKey.trim() })
  }

  return (
    <SourceCardShell icon={icon} name={name} description={t(`metadataSourceProvides_${kind}`)}>
      <Segments
        label={t('metadataSourceMode', { provider: name })}
        value={mode ?? 'managed'}
        options={[
          {
            value: 'managed' as const,
            label: t('metadataModeOfficial'),
            // The official mode exists only for providers AirMeta lists.
            disabled: !config?.[kind].managedAvailable && mode !== 'managed',
          },
          { value: 'custom' as const, label: t('metadataModeCustomShort') },
        ]}
        onChange={(next) => {
          if (next !== mode && !save.isPending) save.mutate({ mode: next })
        }}
      />
      {kind === 'tmdb' && mode === 'custom' ? (
        <label className="block">
          <span className="mb-1.5 block text-[12px] text-ink-3">{t('metadataTmdbKey')}</span>
          <input
            type="password"
            autoComplete="off"
            className={cn(inputClass, 'tracking-[.06em]')}
            placeholder={t('metadataPasteKey')}
            value={draftKey ?? storedKey}
            onChange={(event) => setDraftKey(event.target.value)}
            onBlur={commitKey}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitKey()
            }}
          />
        </label>
      ) : null}
      <SampleBlock sample={sample.data} loading={sample.isFetching || save.isPending} />
      <SampleStatus sample={sample.data} loading={sample.isFetching || save.isPending} />
    </SourceCardShell>
  )
}

function AddonCard({
  id,
  name,
  icon,
  addon,
}: {
  id: MetadataAddonId
  name: string
  icon: ReactNode
  addon: MetadataAddon | undefined
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draftKey, setDraftKey] = useState<string | null>(null)
  const hasKey = Boolean(addon?.keyHint)
  const sample = useSample(id, Boolean(addon) && (!addon?.requiresKey || hasKey))
  const save = useMutation({
    mutationFn: (patch: { enabled?: boolean; apiKey?: string }) => updateMetadataAddon(id, patch),
    onSuccess: async () => {
      setDraftKey(null)
      await queryClient.invalidateQueries({ queryKey: queryKeys.metadata.addons })
      await queryClient.resetQueries({ queryKey: queryKeys.metadata.sample(id) })
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('metadataSaveFailed')),
  })
  const commitKey = () => {
    if (draftKey === null || !draftKey.trim()) return
    save.mutate({ apiKey: draftKey.trim(), ...(addon?.enabled ? {} : { enabled: true }) })
  }
  const enabled = addon?.enabled ?? false

  return (
    <SourceCardShell icon={icon} name={name} description={t(`metadataAddonProvides_${id}`)}>
      {addon?.requiresKey || addon?.servedByAirMeta ? (
        <label className="block">
          <span className="mb-1.5 block text-[12px] text-ink-3">
            {addon.requiresKey ? t(`metadataAddonKey_${id}`) : t('metadataAddonOwnKey')}
          </span>
          <input
            type="password"
            autoComplete="off"
            className={cn(inputClass, 'tracking-[.06em]')}
            placeholder={addon.keyHint ? `••••••••${addon.keyHint}` : t('metadataPasteKey')}
            value={draftKey ?? ''}
            onChange={(event) => setDraftKey(event.target.value)}
            onBlur={commitKey}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitKey()
            }}
          />
          {addon.servedByAirMeta ? (
            <span className="mt-1.5 block text-[12px] text-ink-3">
              {t(hasKey ? 'metadataAddonViaOwnKey' : 'metadataAddonViaAirMeta')}
            </span>
          ) : null}
        </label>
      ) : null}
      {sample.isEnabled ? (
        <SampleBlock sample={sample.data} loading={sample.isFetching || save.isPending} addon={id} />
      ) : null}
      <div className="flex items-center gap-3">
        {enabled ? (
          <SampleStatus
            sample={sample.data}
            loading={sample.isFetching || save.isPending}
            onLabel={t('metadataAddonOn')}
          />
        ) : (
          <DotLabel tone="off">{t('metadataAddonOff')}</DotLabel>
        )}
        <Switch
          className="ml-auto"
          aria-label={t('metadataAddonToggle', { provider: name })}
          checked={enabled}
          disabled={!addon || save.isPending || (addon.requiresKey && !hasKey)}
          onCheckedChange={(checked) => save.mutate({ enabled: checked })}
        />
      </div>
    </SourceCardShell>
  )
}

/** The item a provider just answered with, or why it could not answer. */
function SampleBlock({
  sample,
  loading,
  addon,
}: {
  sample: MetadataSample | undefined
  loading: boolean
  /** An extra source's sample reads as what it adds, without the timing. */
  addon?: MetadataAddonId
}) {
  const { t } = useTranslation()
  if (loading || !sample) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-ground p-3 text-[13px] text-ink-3" aria-live="polite">
        <LoaderCircle className="size-4 animate-spin" />
        {t('metadataSampleReading')}
      </div>
    )
  }
  if (!sample.ok) {
    return (
      <div className="rounded-xl bg-ground p-3" aria-live="polite">
        <b className="block font-semibold text-[14px] text-ink">{t('metadataSampleFailed')}</b>
        <small className="mt-0.5 block break-words text-[12px] text-ink-3">{sample.message}</small>
      </div>
    )
  }
  const title = addon === 'fanart' ? t('metadataFanartLogo') : sample.title
  const meta = addon
    ? [
        addon === 'fanart'
          ? t('metadataAddonUse_fanart')
          : addon === 'bangumi' && sample.subtitle
            ? t('metadataBangumiScore', { score: Number(sample.subtitle).toFixed(1) })
            : sample.subtitle,
      ].filter(Boolean)
    : [
        sample.subtitle,
        sample.mode ? t(sample.mode === 'managed' ? 'metadataSampleViaOfficial' : 'metadataSampleViaCustom') : null,
        sample.language ? languageLabel(sample.language, t) : null,
        `${sample.latencyMs} ms`,
      ].filter(Boolean)
  return (
    <div className="flex items-center gap-3 rounded-xl bg-ground p-3" aria-live="polite">
      {sample.imageUrl ? (
        <img
          src={sample.imageUrl}
          alt=""
          className={cn(
            'flex-none rounded-[5px]',
            sample.imageShape === 'poster' && 'h-[66px] w-11 object-cover',
            sample.imageShape === 'square' && 'size-11 object-cover',
            sample.imageShape === 'logo' && 'h-11 w-[88px] object-contain',
          )}
        />
      ) : null}
      <div className="min-w-0">
        <b className="block truncate font-semibold text-[14px] text-ink">{title}</b>
        <small className="block text-[12px] text-ink-3">{meta.join(' · ')}</small>
      </div>
    </div>
  )
}

function SampleStatus({
  sample,
  loading,
  onLabel,
}: {
  sample: MetadataSample | undefined
  loading: boolean
  onLabel?: string
}) {
  const { t } = useTranslation()
  if (loading || !sample) return <DotLabel tone="off">{t('metadataSampleChecking')}</DotLabel>
  return sample.ok ? (
    <DotLabel tone="ok">{onLabel ?? t('metadataSourceOk')}</DotLabel>
  ) : (
    <DotLabel tone="warn">{t('metadataSourceFailing')}</DotLabel>
  )
}

function languageLabel(language: string, t: (key: string) => string) {
  if (language === 'original') return t('metadataLanguageOriginal')
  return language.startsWith('zh') ? '中文' : language.startsWith('en') ? 'English' : language
}

function PreferencesTab() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const preferences = useQuery({ queryKey: queryKeys.metadata.preferences, queryFn: getMetadataPreferences })
  const save = useMutation({
    mutationFn: (patch: MetadataPreferencesPatch) => updateMetadataPreferences(patch),
    onSuccess: async (next, patch) => {
      queryClient.setQueryData(queryKeys.metadata.preferences, next)
      // Every title already read is in the old language or art; read them again.
      if (patch.language !== undefined || patch.localizedArtwork !== undefined) {
        await queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== 'metadata' || query.queryKey[1] === 'sample',
        })
      }
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('metadataSaveFailed')),
  })
  const refresh = useMutation({
    mutationFn: refreshMetadataNow,
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.metadata.preferences, next)
      toast.success(t('metadataRefreshStarted'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('metadataSaveFailed')),
  })
  const value: MetadataPreferences | undefined = preferences.data

  return (
    <>
      <AdminSection title={t('metadataPrefLanguage')}>
        <PreferenceRow
          title={
            !value?.language
              ? t('metadataPrefLanguageTitle')
              : value.language === 'original'
                ? t('metadataPrefLanguageOriginalTitle')
                : t('metadataPrefLanguageChosenTitle', { language: METADATA_LANGUAGE_NAMES[value.language] })
          }
          description={
            !value?.language
              ? t('metadataPrefLanguageUnset')
              : value.language === 'original'
                ? t('metadataPrefLanguageOriginalBody')
                : t('metadataPrefLanguageBody', { language: METADATA_LANGUAGE_NAMES[value.language] })
          }
        >
          <Segments<MetadataLanguage>
            label={t('metadataPrefLanguage')}
            value={value?.language ?? ('' as MetadataLanguage)}
            options={[
              { value: 'zh-CN', label: METADATA_LANGUAGE_NAMES['zh-CN'] },
              { value: 'en-US', label: METADATA_LANGUAGE_NAMES['en-US'] },
              { value: 'original', label: t('metadataLanguageOriginal') },
            ]}
            onChange={(language) => save.mutate({ language })}
          />
        </PreferenceRow>
      </AdminSection>
      <AdminSection title={t('metadataPrefArtwork')}>
        <PreferenceRow title={t('metadataPrefArtworkTitle')} description={t('metadataPrefArtworkBody')}>
          <Switch
            aria-label={t('metadataPrefArtworkTitle')}
            checked={value?.localizedArtwork ?? true}
            disabled={!value || save.isPending}
            onCheckedChange={(localizedArtwork) => save.mutate({ localizedArtwork })}
          />
        </PreferenceRow>
      </AdminSection>
      <AdminSection title={t('metadataPrefRefresh')}>
        <PreferenceRow
          title={t('metadataPrefRefreshTitle')}
          description={
            value?.lastRefreshedAt
              ? t('metadataPrefRefreshBody', {
                  date: new Date(value.lastRefreshedAt).toLocaleDateString(dateLocale(i18n.language), {
                    month: 'long',
                    day: 'numeric',
                  }),
                })
              : t('metadataPrefRefreshNever')
          }
        >
          <Segments<MetadataRefreshInterval>
            label={t('metadataPrefRefresh')}
            value={value?.refreshInterval ?? 'weekly'}
            options={[
              { value: 'daily', label: t('metadataRefreshDaily') },
              { value: 'weekly', label: t('metadataRefreshWeekly') },
              { value: 'monthly', label: t('metadataRefreshMonthly') },
            ]}
            onChange={(refreshInterval) => save.mutate({ refreshInterval })}
          />
          <button
            type="button"
            className={adminButtonClass}
            disabled={refresh.isPending}
            onClick={() => refresh.mutate()}
          >
            {refresh.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
            {t('metadataRefreshNow')}
          </button>
        </PreferenceRow>
      </AdminSection>
    </>
  )
}

/** Each language by its own name, as language pickers show them. */
const METADATA_LANGUAGE_NAMES: Record<Exclude<MetadataLanguage, 'original'>, string> = {
  'zh-CN': '中文',
  'en-US': 'English',
}

function PreferenceRow({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className={cn(adminCardClass, 'flex flex-col gap-4 sm:flex-row sm:items-center')}>
      <div className="min-w-0 flex-1">
        <b className="block font-bold text-[15px] text-ink">{title}</b>
        <div className="mt-1 text-[13px] text-ink-3">{description}</div>
      </div>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  )
}
