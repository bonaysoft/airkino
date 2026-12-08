import {
  DEFAULT_KNABEN_ENDPOINT,
  INDEXER_MEDIA_KINDS,
  type IndexerKind,
  type IndexerMediaKind,
} from '@shared/types/acquisition'
import type { OnboardingStatus } from '@shared/types/views'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Cloud, Database, LogOut, Search, Server, Sparkles, Tag, Users } from 'lucide-react'
import { type FormEvent, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { AddStorageWizard } from '@/components/admin/add-storage-wizard'
import { adminButtonClass, adminButtonLightClass, DotLabel } from '@/components/admin/admin-ui'
import { JoinPanel } from '@/components/admin/download-nodes'
import { BrandMark } from '@/components/app-shell/app-sidebar'
import { FullPageLoading } from '@/components/app-shell/full-page-loading'
import { Input } from '@/components/ui/input'
import { PendingClaim, useCloudClaim } from '@/features/license/cloud-account'
import { useEdition, useProGate } from '@/features/license/pro-gate'
import { useDownloaders } from '@/hooks/use-downloader-queries'
import { useOnboarding } from '@/hooks/use-onboarding'
import { createIndexer } from '@/lib/api'
import { sessionQueryKey, signOut } from '@/lib/identity'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

type StepId = 'downloader' | 'indexer' | 'storage' | 'metadata' | 'members'
type DownloaderMode = 'hosted' | 'self-hosted'
type IndexerFormKind = Exclude<IndexerKind, 'jackett'>

const STEP_ORDER: readonly StepId[] = ['downloader', 'indexer', 'storage', 'metadata', 'members']

const DEFAULT_ENDPOINTS: Record<IndexerFormKind, string> = {
  knaben: DEFAULT_KNABEN_ENDPOINT,
  yts: 'https://movies-api.accel.li',
  torrentscsv: 'https://torrents-csv.com',
  subsplease: 'https://subsplease.org',
  prowlarr: 'http://127.0.0.1:9696',
  torznab: 'http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab/',
}

const INDEXER_KINDS: readonly IndexerFormKind[] = ['knaben', 'yts', 'torrentscsv', 'subsplease', 'prowlarr', 'torznab']
const API_KEY_KINDS: readonly IndexerFormKind[] = ['prowlarr', 'torznab']
const VIDEO_ONLY_KINDS: readonly IndexerFormKind[] = ['yts', 'subsplease']

function initialStepFor(status: OnboardingStatus): StepId {
  if (!status.steps.downloader.done) return 'downloader'
  if (!status.steps.indexer.done) return 'indexer'
  if (!status.steps.storage.done) return 'storage'
  if (!status.steps.metadata.done) return 'metadata'
  return 'members'
}

export function OnboardingPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const onboarding = useOnboarding()
  const [activeStep, setActiveStep] = useState<StepId | null>(null)

  const status = onboarding.data
  const currentStep: StepId = activeStep ?? (status ? initialStepFor(status) : 'downloader')

  useEffect(() => {
    if (!status || activeStep !== null) return
    setActiveStep(initialStepFor(status))
  }, [status, activeStep])

  async function handleSignOut() {
    await signOut()
    await queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    navigate('/login', { replace: true })
  }

  if (onboarding.isPending) return <FullPageLoading />

  if (onboarding.isError || !status) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-ground p-6 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-ground-raise p-6">
          <h1 className="font-bold text-[18px]">{t('onboardingTitle')}</h1>
          <p className="mt-2 text-[14px] text-ink-3">{t('onboardingLoadFailed')}</p>
          <button type="button" className={cn(adminButtonLightClass, 'mt-4')} onClick={() => void onboarding.refetch()}>
            {t('tryAgain')}
          </button>
        </div>
      </main>
    )
  }

  const stepMeta: Record<StepId, { title: string; required: boolean; done: boolean; icon: typeof Cloud }> = {
    downloader: {
      title: t('onboardingStepDownloader'),
      required: true,
      done: status.steps.downloader.done,
      icon: Server,
    },
    indexer: {
      title: t('onboardingStepIndexer'),
      required: true,
      done: status.steps.indexer.done,
      icon: Search,
    },
    storage: {
      title: t('onboardingStepStorage'),
      required: true,
      done: status.steps.storage.done,
      icon: Database,
    },
    metadata: {
      title: t('onboardingStepMetadata'),
      required: false,
      done: status.steps.metadata.done,
      icon: Tag,
    },
    members: {
      title: t('onboardingStepMembers'),
      required: false,
      done: status.steps.members.done,
      icon: Users,
    },
  }

  const nextStep = () => {
    const index = STEP_ORDER.indexOf(currentStep)
    const next = STEP_ORDER[index + 1]
    if (next) setActiveStep(next)
  }

  return (
    <div className="min-h-dvh bg-ground text-ink">
      <header className="border-line border-b bg-ground-raise/70 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <BrandMark className="size-9" />
            <div>
              <h1 className="font-bold text-[17px] text-ink leading-tight tracking-[-0.015em]">
                {t('onboardingTitle')}
              </h1>
              <p className="text-[12.5px] text-ink-3">{t('onboardingSubtitle')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {status.required ? null : (
              <Link to="/admin" className={adminButtonClass}>
                {t('navAdminOverview')}
              </Link>
            )}
            <button type="button" className={adminButtonClass} onClick={() => void handleSignOut()}>
              <LogOut className="size-3.5" aria-hidden="true" />
              {t('signOut')}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-8">
        {status.required ? (
          <div
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-ground-raise px-5 py-4"
          >
            <p className="text-[13.5px] text-ink-2">{t('onboardingRequiredNotice')}</p>
            <div className="flex items-center gap-3 text-[12.5px]">
              <DotLabel tone={status.steps.downloader.done ? 'ok' : 'warn'}>{t('onboardingStepDownloader')}</DotLabel>
              <DotLabel tone={status.steps.indexer.done ? 'ok' : 'warn'}>{t('onboardingStepIndexer')}</DotLabel>
              <DotLabel tone={status.steps.storage.done ? 'ok' : 'warn'}>{t('onboardingStepStorage')}</DotLabel>
            </div>
          </div>
        ) : (
          <div
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-ground-raise px-5 py-4"
          >
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-glass-hover text-ink">
                <Sparkles className="size-4" aria-hidden="true" />
              </span>
              <div>
                <p className="font-semibold text-[15px] text-ink">{t('onboardingReadyTitle')}</p>
                <p className="text-[13px] text-ink-3">{t('onboardingReadyBody')}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/films/discover" className={adminButtonLightClass}>
                {t('onboardingRequestFirst')}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
              <Link to="/admin" className={adminButtonClass}>
                {t('navAdminOverview')}
              </Link>
            </div>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
          <nav aria-label={t('onboardingStepsNav')} className="flex flex-col gap-1.5">
            {STEP_ORDER.map((id, index) => {
              const meta = stepMeta[id]
              const active = currentStep === id
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'step' : undefined}
                  onClick={() => setActiveStep(id)}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors',
                    active
                      ? 'border-line bg-ground-raise text-ink'
                      : 'border-transparent bg-transparent text-ink-2 hover:bg-glass',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-full font-semibold text-[12px]',
                      meta.done
                        ? 'bg-ready/15 text-ready'
                        : active
                          ? 'bg-ink text-ground'
                          : 'bg-glass-hover text-ink-3',
                    )}
                  >
                    {meta.done ? <Check className="size-3.5" aria-hidden="true" /> : index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[14px]">{meta.title}</span>
                    <span className="block text-[11.5px] text-ink-3">
                      {meta.done
                        ? t('onboardingStepDone')
                        : meta.required
                          ? t('onboardingStepRequired')
                          : t('onboardingStepOptional')}
                    </span>
                  </span>
                </button>
              )
            })}
          </nav>

          <section className="rounded-2xl border border-line bg-ground-raise p-6 sm:p-7">
            {currentStep === 'downloader' ? (
              <DownloaderStep status={status} onNext={nextStep} />
            ) : currentStep === 'indexer' ? (
              <IndexerStep status={status} onNext={nextStep} />
            ) : currentStep === 'storage' ? (
              <StorageStep status={status} onNext={nextStep} />
            ) : currentStep === 'metadata' ? (
              <OptionalStep
                icon={Tag}
                title={t('onboardingMetadataTitle')}
                description={t('onboardingMetadataLead')}
                done={status.steps.metadata.done}
                statusText={
                  status.steps.metadata.done
                    ? t('onboardingMetadataReady', { count: status.steps.metadata.configuredCount })
                    : t('onboardingMetadataMissing')
                }
                locked={status.required}
                actionLabel={t('onboardingOpenMetadata')}
                actionTo="/admin/media-sources"
                onSkip={nextStep}
              />
            ) : (
              <OptionalStep
                icon={Users}
                title={t('onboardingMembersTitle')}
                description={t('onboardingMembersLead')}
                done={status.steps.members.done}
                statusText={t('onboardingMembersCount', { count: status.steps.members.count })}
                locked={status.required}
                actionLabel={t('onboardingOpenUsers')}
                actionTo="/admin/users"
              />
            )}
          </section>
        </div>
      </main>
    </div>
  )
}

function DownloaderStep({ status, onNext }: { status: OnboardingStatus; onNext: () => void }) {
  const { t } = useTranslation()
  const edition = useEdition()
  const account = edition.data?.account ?? null
  const { claim, clearClaim, start } = useCloudClaim(Boolean(account))
  const [mode, setMode] = useState<DownloaderMode>('hosted')
  const [joining, setJoining] = useState(false)
  const downloaders = useDownloaders(joining ? 3_000 : false)
  const gate = useProGate()

  const { done, hosted, selfHostedCount } = status.steps.downloader

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-[19px] text-ink tracking-[-0.015em]">{t('onboardingDownloaderTitle')}</h2>
          <p className="mt-1 text-[13.5px] text-ink-3 leading-relaxed">{t('onboardingDownloaderLead')}</p>
        </div>
        {done ? <DotLabel tone="ok">{t('onboardingStepDone')}</DotLabel> : null}
      </div>

      {done ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-glass p-4">
          <div className="text-[13.5px] text-ink-2">
            {hosted
              ? t('onboardingDownloaderHostedActive')
              : t('onboardingDownloaderSelfHostedActive', { count: selfHostedCount })}
          </div>
          <button type="button" className={adminButtonLightClass} onClick={onNext}>
            {t('onboardingNextStep')}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <fieldset
        aria-label={t('onboardingDownloaderChoice')}
        className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2"
      >
        <button
          type="button"
          aria-pressed={mode === 'hosted'}
          onClick={() => setMode('hosted')}
          className={cn(
            'flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors',
            mode === 'hosted' ? 'border-ink/40 bg-glass-hover' : 'border-line bg-glass/50 hover:bg-glass',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-[14.5px] text-ink">
              <Cloud className="size-4" aria-hidden="true" />
              {t('onboardingDownloaderHostedTitle')}
            </span>
            <span className="rounded-full bg-ink px-2 py-0.5 font-semibold text-[11px] text-ground">
              {t('onboardingRecommended')}
            </span>
          </div>
          <p className="text-[12.5px] text-ink-3 leading-relaxed">{t('onboardingDownloaderHostedDesc')}</p>
        </button>

        <button
          type="button"
          aria-pressed={mode === 'self-hosted'}
          onClick={() => setMode('self-hosted')}
          className={cn(
            'flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors',
            mode === 'self-hosted' ? 'border-ink/40 bg-glass-hover' : 'border-line bg-glass/50 hover:bg-glass',
          )}
        >
          <span className="inline-flex items-center gap-2 font-semibold text-[14.5px] text-ink">
            <Server className="size-4" aria-hidden="true" />
            {t('onboardingDownloaderSelfHostedTitle')}
          </span>
          <p className="text-[12.5px] text-ink-3 leading-relaxed">{t('onboardingDownloaderSelfHostedDesc')}</p>
        </button>
      </fieldset>

      {mode === 'hosted' ? (
        <div className="rounded-xl border border-line bg-glass/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-[14.5px] text-ink">{t('onboardingHostedActionTitle')}</p>
              <p className="mt-1 text-[13px] text-ink-3 leading-relaxed">
                {account
                  ? t('onboardingHostedConnectedAccount', { name: account.name })
                  : t('onboardingHostedActionBody')}
              </p>
            </div>
            {account || claim ? null : (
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
          {claim && !account ? (
            <div className="mt-4 [&>div]:mx-0 [&>div]:mt-0">
              <PendingClaim claim={claim} onRestart={clearClaim} />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          {joining ? (
            <JoinPanel
              target="1"
              nodes={downloaders.data ?? []}
              onIssued={() => undefined}
              onClose={() => setJoining(false)}
              onProRequired={gate.explains}
            />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-glass/40 p-5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-[14.5px] text-ink">{t('onboardingSelfHostedActionTitle')}</p>
                <p className="mt-1 text-[13px] text-ink-3 leading-relaxed">{t('onboardingSelfHostedActionBody')}</p>
              </div>
              <button type="button" className={adminButtonLightClass} onClick={() => setJoining(true)}>
                {t('nodesAdd')}
              </button>
            </div>
          )}
          {gate.dialog}
        </div>
      )}
    </div>
  )
}

function IndexerStep({ status, onNext }: { status: OnboardingStatus; onNext: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [kind, setKind] = useState<IndexerFormKind>('knaben')
  const [endpoint, setEndpoint] = useState(DEFAULT_ENDPOINTS.knaben)
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState<string | null>(null)

  const needsKey = API_KEY_KINDS.includes(kind)

  const add = useMutation({
    mutationFn: () => {
      const mediaKinds: IndexerMediaKind[] = VIDEO_ONLY_KINDS.includes(kind) ? ['video'] : [...INDEXER_MEDIA_KINDS]
      return createIndexer({
        kind,
        endpoint: endpoint.trim(),
        credentials: needsKey ? { apiKey: apiKey.trim() } : {},
        options: {},
        enabled: true,
        priority: 1,
        mediaKinds,
      })
    },
    onSuccess: async () => {
      setError(null)
      setApiKey('')
      toast.success(t('onboardingIndexerAdded'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.indexers }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }),
        queryClient.invalidateQueries({ queryKey: queryKeys.edition }),
      ])
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : t('onboardingIndexerAddFailed'))
    },
  })

  function handleKindChange(next: IndexerFormKind) {
    setKind(next)
    setEndpoint(DEFAULT_ENDPOINTS[next])
    setError(null)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!endpoint.trim()) {
      setError(t('onboardingIndexerEndpointRequired'))
      return
    }
    if (needsKey && !apiKey.trim()) {
      setError(t('onboardingIndexerApiKeyRequired'))
      return
    }
    add.mutate()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-[19px] text-ink tracking-[-0.015em]">{t('onboardingIndexerTitle')}</h2>
          <p className="mt-1 text-[13.5px] text-ink-3 leading-relaxed">{t('onboardingIndexerLead')}</p>
        </div>
        {status.steps.indexer.done ? <DotLabel tone="ok">{t('onboardingStepDone')}</DotLabel> : null}
      </div>

      {status.steps.indexer.done ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-glass p-4">
          <div className="text-[13.5px] text-ink-2">
            {t('onboardingIndexerConfigured', { count: status.steps.indexer.count })}
          </div>
          <button type="button" className={adminButtonLightClass} onClick={onNext}>
            {t('onboardingNextStep')}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <span className="mb-2 block font-semibold text-[12.5px] text-ink-2">{t('onboardingIndexerProvider')}</span>
            <div className="flex flex-wrap gap-2">
              {INDEXER_KINDS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={kind === item}
                  onClick={() => handleKindChange(item)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 font-semibold text-[13px] transition-colors',
                    kind === item
                      ? 'border-ink/40 bg-glass-hover text-ink'
                      : 'border-line bg-glass/50 text-ink-2 hover:bg-glass',
                  )}
                >
                  {t(`onboardingIndexerProvider_${item}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="onboarding-indexer-endpoint" className="block font-semibold text-[12.5px] text-ink-2">
              {t('onboardingIndexerEndpoint')}
            </label>
            <Input
              id="onboarding-indexer-endpoint"
              type="url"
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              className="font-mono text-base mouse:text-[13px]"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {needsKey ? (
            <div className="space-y-1.5">
              <label htmlFor="onboarding-indexer-apikey" className="block font-semibold text-[12.5px] text-ink-2">
                {t('onboardingIndexerApiKey')}
              </label>
              <Input
                id="onboarding-indexer-apikey"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                className="font-mono text-base mouse:text-[13px]"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-[13px] text-danger">
              {error}
            </p>
          ) : null}

          <div className="flex items-center gap-3 pt-1">
            <button type="submit" className={adminButtonLightClass} disabled={add.isPending}>
              {t('onboardingAddIndexer')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function StorageStep({ status, onNext }: { status: OnboardingStatus; onNext: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const gate = useProGate()
  const [wizardOpen, setWizardOpen] = useState(false)

  async function refreshStorageState() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.storages }),
      queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }),
      queryClient.invalidateQueries({ queryKey: queryKeys.edition }),
    ])
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-glass-hover text-ink">
            <Database className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-bold text-[19px] text-ink tracking-[-0.015em]">{t('onboardingStorageTitle')}</h2>
            <p className="mt-1 text-[13.5px] text-ink-3 leading-relaxed">{t('onboardingStorageLead')}</p>
          </div>
        </div>
        {status.steps.storage.done ? <DotLabel tone="ok">{t('onboardingStepDone')}</DotLabel> : null}
      </div>

      {status.steps.storage.done ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-glass p-4">
          <div className="text-[13.5px] text-ink-2">
            {t('onboardingStorageConfigured', {
              count: status.steps.storage.count,
              healthy: status.steps.storage.healthyCount,
            })}
          </div>
          <button type="button" className={adminButtonLightClass} onClick={onNext}>
            {t('onboardingNextStep')}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-glass/40 p-5">
          <p className="min-w-0 flex-1 text-[13.5px] text-ink-2">{t('onboardingStorageMissing')}</p>
          <button
            type="button"
            className={adminButtonLightClass}
            onClick={() => {
              if (!gate.allowsMore('storages')) return
              setWizardOpen(true)
            }}
          >
            {t('onboardingAddStorage')}
          </button>
        </div>
      )}

      <AddStorageWizard
        open={wizardOpen}
        existingCount={status.steps.storage.count}
        onOpenChange={setWizardOpen}
        onCreated={() => {
          void refreshStorageState()
        }}
        onScanCreated={() => {
          setWizardOpen(false)
          void refreshStorageState()
        }}
        onEditCreated={() => {
          setWizardOpen(false)
          void refreshStorageState()
        }}
        onCreateError={gate.explains}
      />
      {gate.dialog}
    </div>
  )
}

function OptionalStep({
  icon: Icon,
  title,
  description,
  done,
  statusText,
  locked,
  actionLabel,
  actionTo,
  onSkip,
}: {
  icon: typeof Database
  title: string
  description: string
  done: boolean
  statusText: string
  locked: boolean
  actionLabel: string
  actionTo: string
  onSkip?: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-glass-hover text-ink">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-bold text-[19px] text-ink tracking-[-0.015em]">{title}</h2>
            <p className="mt-1 text-[13.5px] text-ink-3 leading-relaxed">{description}</p>
          </div>
        </div>
        {done ? <DotLabel tone="ok">{t('onboardingStepDone')}</DotLabel> : null}
      </div>

      <div className="rounded-xl border border-line bg-glass/40 p-4 text-[13.5px] text-ink-2">{statusText}</div>

      <div className="flex flex-wrap items-center gap-3">
        {locked ? (
          <p className="text-[13px] text-ink-3">{t('onboardingFinishRequiredFirst')}</p>
        ) : (
          <Link to={actionTo} className={adminButtonLightClass}>
            {actionLabel}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        )}
        {onSkip ? (
          <button type="button" className={adminButtonClass} onClick={onSkip}>
            {done ? t('onboardingNextStep') : t('onboardingSkipForNow')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
