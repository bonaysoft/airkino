import type {
  DownloaderSummary,
  DownloadSummary,
  RequestSummary,
  StorageScanFile,
  StorageSummary,
  StorageUsage,
} from '@shared/types'
import { HOSTED_DOWNLOADER_KIND } from '@shared/types'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { AdminGlyph, GlyphTile } from '@/components/admin/admin-glyphs'
import {
  AdminBar,
  AdminMain,
  AdminSection,
  adminButtonClass,
  adminCardClass,
  CapacityBar,
  CapacityLegend,
  DotLabel,
  formatSize,
  formatSizeOf,
  formatSpeed,
  fromNow,
  spokenDay,
  storageCapacity,
} from '@/components/admin/admin-ui'
import { fulfilmentReason } from '@/components/requests/request-status'
import { titlePath } from '@/components/title/poster'
import { Skeleton } from '@/components/ui/skeleton'
import { useAppRuntimeConfig, useIndexers } from '@/hooks/use-admin-queries'
import { useRunningDownloads } from '@/hooks/use-download-task-queries'
import { useDownloaders } from '@/hooks/use-downloader-queries'
import { useRecentLibraryTitles } from '@/hooks/use-media-queries'
import { approvalTabFilters, useRequests } from '@/hooks/use-request-queries'
import { useStorages, useStorageUsage, useUnidentifiedFiles } from '@/hooks/use-storage-queries'
import { cn } from '@/lib/utils'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** How many recently added titles the overview shows. */
const RECENT_TITLES = 12

/**
 * Admin › Overview (admin-overview.html): what needs the administrator, the library and its
 * storages, running downloads and recent titles. While a new instance lacks a setup step, the
 * steps lead the page and only the sections with something in them follow.
 */
export function AdminOverviewPage() {
  const { t } = useTranslation()
  const storages = useStorages()
  const downloaders = useDownloaders()
  const indexers = useIndexers()
  const runtime = useAppRuntimeConfig()
  const setupLoaded = storages.isSuccess && downloaders.isSuccess && indexers.isSuccess && runtime.isSuccess
  const steps = setupSteps({
    storages: storages.data ?? [],
    downloaders: downloaders.data ?? [],
    indexerEnabled: (indexers.data ?? []).some((indexer) => indexer.enabled),
    metadataConfigured: runtime.data?.tmdb.configured ?? false,
  })
  const settingUp = setupLoaded && !steps.every((step) => step.done)
  const enabledStorages = (storages.data ?? []).filter((storage) => storage.isEnabled)
  const nodes = (downloaders.data ?? []).filter((downloader) => downloader.enabled)

  return (
    <>
      <AdminBar title={t('navAdminOverview')} />
      <AdminMain>
        {settingUp ? <SetupChecklist steps={steps} /> : null}
        <NeedsYou storages={storages.data ?? []} hideWhenEmpty={settingUp} />
        {!settingUp || enabledStorages.length > 0 ? <LibrarySection storages={enabledStorages} /> : null}
        {!settingUp || nodes.length > 0 ? <DownloadingSection nodes={nodes} /> : null}
        <RecentSection />
        {!setupLoaded ? <span className="sr-only">{t('loading')}</span> : null}
      </AdminMain>
    </>
  )
}

interface SetupStep {
  key: 'storage' | 'download' | 'indexer' | 'metadata'
  to: string
  done: boolean
}

/** The setup steps in dependency order: storage, download node or hosted download, indexer, metadata. */
export function setupSteps(input: {
  storages: StorageSummary[]
  downloaders: DownloaderSummary[]
  indexerEnabled: boolean
  metadataConfigured: boolean
}): SetupStep[] {
  return [
    { key: 'storage', to: '/admin/storages', done: input.storages.some((storage) => storage.isEnabled) },
    {
      key: 'download',
      to: '/admin/downloaders',
      done: input.downloaders.some(
        (downloader) => downloader.enabled && (downloader.node !== null || downloader.kind === HOSTED_DOWNLOADER_KIND),
      ),
    },
    { key: 'indexer', to: '/admin/indexers', done: input.indexerEnabled },
    { key: 'metadata', to: '/admin/media-sources', done: input.metadataConfigured },
  ]
}

/** The setup steps, in order, the next one marked; the order is the numbering. */
function SetupChecklist({ steps }: { steps: SetupStep[] }) {
  const { t } = useTranslation()
  const current = steps.find((step) => !step.done)?.key
  return (
    <AdminSection title={t('overviewSetupTitle')} summary={t('overviewSetupSummary')}>
      <ol className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((step) => (
          <li
            key={step.key}
            aria-current={step.key === current ? 'step' : undefined}
            className={cn(
              'flex min-h-[150px] flex-col gap-2 rounded-[14px] border border-line bg-ground-raise p-4',
              step.key === current && 'border-[rgba(243,239,233,.35)]',
              step.done && 'opacity-70',
            )}
          >
            <b className="font-semibold text-[15px] text-ink">{t(`overviewSetup_${step.key}`)}</b>
            <p className="flex-1 text-[13px] text-ink-3 leading-normal">{t(`overviewSetup_${step.key}Hint`)}</p>
            {step.done ? (
              <span className="flex items-center gap-1.5 font-semibold text-[13px] text-ready">
                <AdminGlyph name="check" className="size-3.5" />
                {t('overviewSetupDone')}
              </span>
            ) : (
              <Link to={step.to} className="flex items-center gap-1.5 font-bold text-[13px] text-ink">
                {t('overviewSetupGo')}
                <AdminGlyph name="chev" className="size-3.5" />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </AdminSection>
  )
}

function NeedsYou({ storages, hideWhenEmpty }: { storages: StorageSummary[]; hideWhenEmpty: boolean }) {
  const { t, i18n } = useTranslation()
  const pending = useRequests(approvalTabFilters.pending)
  const attention = useRequests(approvalTabFilters.attention)
  const files = useUnidentifiedFiles()
  const pendingItems = pending.data?.pages.flatMap((page) => page.items) ?? []
  const pendingTotal = pending.data?.pages[0]?.total ?? 0
  const attentionItems = attention.data?.pages.flatMap((page) => page.items) ?? []
  const attentionTotal = attention.data?.pages[0]?.total ?? 0
  const unidentified = files.data ?? []
  const loading = pending.isLoading || attention.isLoading || files.isLoading
  const nothing = !loading && pendingTotal === 0 && attentionTotal === 0 && unidentified.length === 0
  if (nothing && hideWhenEmpty) return null
  const fileStorages = [...new Set(unidentified.map((file) => file.storageId))]

  return (
    <AdminSection title={t('overviewNeedsYou')}>
      {loading ? <Skeleton className="h-[150px] rounded-[14px]" /> : null}
      {nothing ? <p className={cn(adminCardClass, 'text-[14px] text-ink-3')}>{t('overviewNothingNeedsYou')}</p> : null}
      {!loading && !nothing ? (
        <div className="grid gap-3.5 md:grid-cols-3">
          {pendingTotal > 0 ? (
            <AttentionCard
              to="/admin/requests"
              art={<PosterStack requests={pendingItems} />}
              title={t('overviewPendingTitle', { count: pendingTotal })}
              detail={requesterLine(pendingItems, t)}
              action={t('overviewPendingAction')}
            />
          ) : null}
          {attentionTotal > 0 ? (
            <AttentionCard
              to={
                attentionTotal === 1 && attentionItems[0]
                  ? `/admin/requests?tab=attention&pick=${attentionItems[0].id}`
                  : '/admin/requests?tab=attention'
              }
              art={<PosterStack requests={attentionItems} />}
              title={
                attentionTotal === 1 && attentionItems[0]
                  ? t('overviewAttentionOne', { title: attentionItems[0].title })
                  : t('overviewAttentionMany', { count: attentionTotal })
              }
              detail={attentionItems[0] ? attentionDetail(attentionItems[0], t) : null}
              action={attentionTotal === 1 ? t('overviewAttentionPick') : t('overviewAttentionReview')}
            />
          ) : null}
          {unidentified.length > 0 ? (
            <AttentionCard
              to={
                fileStorages.length === 1
                  ? `/admin/storages?match=1&storage=${fileStorages[0]}`
                  : '/admin/storages?match=1'
              }
              art={<GlyphTile name="file" />}
              title={t('overviewUnidentifiedTitle', { count: unidentified.length })}
              detail={unidentifiedLine(unidentified, storages, t, i18n.language)}
              action={t('overviewUnidentifiedAction')}
            />
          ) : null}
        </div>
      ) : null}
    </AdminSection>
  )
}

function AttentionCard({
  to,
  art,
  title,
  detail,
  action,
}: {
  to: string
  art: ReactNode
  title: string
  detail: ReactNode
  action: string
}) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-3 rounded-[14px] border border-line bg-ground-raise p-4 transition-colors hover:border-[rgba(243,239,233,.25)]"
    >
      <div className="flex h-[66px] items-center">{art}</div>
      <div>
        <b className="font-semibold text-[15px] text-ink">{title}</b>
        {detail ? <p className="mt-1 text-[13px] text-ink-3 leading-normal">{detail}</p> : null}
      </div>
      <span className="mt-auto flex items-center gap-1.5 font-bold text-[13px] text-ink">
        {action}
        <AdminGlyph name="chev" className="size-3.5" />
      </span>
    </Link>
  )
}

function PosterStack({ requests }: { requests: RequestSummary[] }) {
  const images = [...new Set(requests.flatMap((request) => (request.imageUrl ? [request.imageUrl] : [])))].slice(0, 3)
  if (images.length === 0) return <GlyphTile name="file" />
  return (
    <div className="flex">
      {images.map((url) => (
        <img
          key={url}
          src={url}
          alt=""
          className="-mr-3.5 h-[66px] w-11 rounded-md border-2 border-ground-raise object-cover"
        />
      ))}
    </div>
  )
}

/** "Lin 2, Mum 1": who the pending requests are from, by how many. */
function requesterLine(requests: RequestSummary[], t: Translate): string {
  const counts = new Map<string, number>()
  for (const request of requests) counts.set(request.requester.name, (counts.get(request.requester.name) ?? 0) + 1)
  return [...counts].map(([name, count]) => t('overviewRequesterCount', { name, count })).join(t('listSeparator'))
}

/** Why fulfilment stopped: the releases found and the rules they failed, when the search found any. */
export function attentionDetail(request: RequestSummary, t: Translate): string {
  const detail = request.fulfilmentDetail
  if (request.fulfilmentMessage === 'no-release' && detail && detail.found > 0 && detail.rejections.length > 0) {
    const reasons = detail.rejections
      .slice(0, 2)
      .map((reason) => t(`rejection_${reason}`))
      .join(t('overviewReasonOr'))
    return t('overviewAttentionFound', { count: detail.found, reasons })
  }
  return fulfilmentReason(request, t)
}

function unidentifiedLine(files: StorageScanFile[], storages: StorageSummary[], t: Translate, language: string) {
  const names = [...new Set(files.map((file) => file.storageId))].map(
    (id) => storages.find((storage) => storage.id === id)?.name ?? id,
  )
  const latest = files.reduce((value, file) => (file.scannedAt > value ? file.scannedAt : value), '')
  const guessed = files.filter((file) => file.guessed).length
  const from = t('overviewUnidentifiedFrom', {
    storages: names.join(t('listSeparator')),
    day: spokenDay(latest, t, language),
  })
  return guessed > 0 ? t('overviewUnidentifiedGuessed', { from, count: guessed }) : from
}

function LibrarySection({ storages }: { storages: StorageSummary[] }) {
  const { t } = useTranslation()
  const usage = useStorageUsage()
  const reports = usage.data?.storages ?? []
  const totalUsed = reports.reduce((sum, report) => sum + storageCapacity(report).usedBytes, 0)
  const library = usage.data?.library
  return (
    <AdminSection
      title={t('overviewLibrary')}
      summary={
        usage.data && storages.length > 0
          ? t('overviewLibrarySummary', { size: formatSize(totalUsed), count: storages.length })
          : undefined
      }
      actions={
        <Link to="/admin/storages" className={adminButtonClass}>
          {t('overviewManageStorages')}
        </Link>
      }
    >
      <div className={adminCardClass}>
        {usage.isLoading ? <Skeleton className="h-24 rounded-xl" /> : null}
        {library ? (
          <dl className="flex flex-wrap gap-x-9 gap-y-4">
            <LibraryFigure value={library.movies} label={t('overviewLibraryMovies')} />
            <LibraryFigure
              value={library.series}
              label={t('overviewLibrarySeries', { episodes: library.episodes.toLocaleString('en-US') })}
            />
          </dl>
        ) : null}
        {storages.length > 0 && usage.data ? (
          <div className="mt-[22px] flex flex-col gap-4">
            {storages.map((storage) => (
              <StorageCapacityRow
                key={storage.id}
                name={storage.name}
                usage={reports.find((report) => report.storageId === storage.id)}
              />
            ))}
          </div>
        ) : null}
        {storages.length > 0 && usage.data ? <CapacityLegend /> : null}
        {usage.error ? (
          <p role="alert" className="text-[#f08a7e] text-sm">
            {usage.error instanceof Error ? usage.error.message : t('overviewUsageFailed')}
          </p>
        ) : null}
      </div>
    </AdminSection>
  )
}

function LibraryFigure({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className="font-bold text-[28px] text-ink tabular-nums tracking-[-0.02em]">
        {value.toLocaleString('en-US')}
      </dd>
    </div>
  )
}

function StorageCapacityRow({ name, usage }: { name: string; usage: StorageUsage | undefined }) {
  const { t } = useTranslation()
  const capacity = storageCapacity(usage)
  return (
    <div>
      <div className="mb-2 flex justify-between gap-3 text-[13px]">
        <span className="truncate text-ink">{name}</span>
        <span className={cn('shrink-0 text-ink-3 tabular-nums', capacity.nearlyFull && 'text-in-flight')}>
          {capacity.totalBytes === null
            ? formatSize(capacity.usedBytes)
            : formatSizeOf(capacity.usedBytes, capacity.totalBytes)}
          {capacity.nearlyFull ? ` · ${t('capacityNearlyFull')}` : null}
        </span>
      </div>
      <CapacityBar usage={usage} />
    </div>
  )
}

function DownloadingSection({ nodes }: { nodes: DownloaderSummary[] }) {
  const { t } = useTranslation()
  const running = useRunningDownloads()
  const active = useRequests({ group: 'active' })
  const tasks = running.data?.items ?? []
  const speed = tasks.reduce((sum, task) => sum + task.downloadBps, 0)
  const posters = new Map<string, string>()
  for (const request of active.data?.pages.flatMap((page) => page.items) ?? []) {
    if (request.download && request.imageUrl) posters.set(request.download.id, request.imageUrl)
  }
  return (
    <AdminSection
      title={t('overviewDownloading')}
      summary={
        tasks.length > 0
          ? t('overviewDownloadingSummary', { count: running.data?.total ?? tasks.length, speed: formatSpeed(speed) })
          : undefined
      }
      actions={
        <Link to="/admin/downloaders" className={adminButtonClass}>
          {t('overviewManageNodes')}
        </Link>
      }
    >
      {nodes.length === 0 ? (
        <p className={cn(adminCardClass, 'text-[14px] text-ink-3')}>{t('overviewNoNodes')}</p>
      ) : (
        <div className="grid gap-3.5 md:grid-cols-2">
          {nodes.map((node) => (
            <NodeTile
              key={node.id}
              node={node}
              tasks={tasks.filter((task) => task.downloaderId === node.id)}
              posters={posters}
            />
          ))}
        </div>
      )}
    </AdminSection>
  )
}

/** `Linux · amd64 · v0.9.2`: where a node runs and which agent it runs. */
export function nodeSubtitle(node: DownloaderSummary, t: Translate): string | null {
  if (node.kind === HOSTED_DOWNLOADER_KIND) return t('overviewHostedSubtitle')
  const parts: string[] = []
  const [os, arch] = (node.node?.platform ?? '').split('/')
  if (os) parts.push(OS_NAMES[os] ?? os)
  if (arch) parts.push(arch)
  if (node.node?.agentVersion) parts.push(`v${node.node.agentVersion.replace(/^v/u, '')}`)
  return parts.length > 0 ? parts.join(' · ') : null
}

const OS_NAMES: Record<string, string> = { linux: 'Linux', darwin: 'macOS', windows: 'Windows', freebsd: 'FreeBSD' }

function NodeTile({
  node,
  tasks,
  posters,
}: {
  node: DownloaderSummary
  tasks: DownloadSummary[]
  posters: Map<string, string>
}) {
  const { t, i18n } = useTranslation()
  const online = node.healthStatus === 'online'
  const name =
    node.kind === HOSTED_DOWNLOADER_KIND
      ? t('overviewHostedDownload')
      : (node.node?.nodeName ?? node.description ?? t('overviewUnnamedNode'))
  const subtitle = nodeSubtitle(node, t)
  const lastSeen = node.node?.lastSeenAt ?? null
  return (
    <div className={cn('rounded-2xl border border-line bg-ground-raise p-[18px]', !online && 'opacity-70')}>
      <div className="flex items-center gap-2.5">
        <GlyphTile name="server" />
        <div className="min-w-0">
          <b className="block truncate font-semibold text-[16px] text-ink">{name}</b>
          {subtitle ? <small className="mt-0.5 block truncate text-[13px] text-ink-3">{subtitle}</small> : null}
        </div>
        <span className="ml-auto shrink-0">
          <DotLabel tone={online ? 'ok' : 'off'}>
            {online
              ? t('overviewNode_online')
              : node.healthStatus === 'offline' && lastSeen
                ? t('overviewNodeOfflineSince', { when: fromNow(lastSeen, i18n.language) })
                : t(`overviewNode_${node.healthStatus}`)}
          </DotLabel>
        </span>
      </div>
      {tasks.length === 0 ? (
        <p className="mt-3 border-line border-t pt-[18px] pb-1 text-[13px] text-ink-3">
          {online ? t('overviewNodeIdle') : t('overviewNodeOffline')}
          {!online && node.usesLegacyToken ? ` ${t('overviewNodeOutdated')}` : null}
        </p>
      ) : (
        <ul className="mt-3.5">
          {tasks.map((task) => (
            <DownloadRow key={task.id} task={task} poster={posters.get(task.id) ?? null} />
          ))}
        </ul>
      )}
    </div>
  )
}

function DownloadRow({ task, poster }: { task: DownloadSummary; poster: string | null }) {
  const { t } = useTranslation()
  const progress = task.totalBytes ? Math.min(100, (task.downloadedBytes / task.totalBytes) * 100) : null
  const remaining = task.totalBytes !== null ? Math.max(0, task.totalBytes - task.downloadedBytes) : null
  const minutes =
    remaining !== null && task.downloadBps > 0 ? Math.max(1, Math.ceil(remaining / task.downloadBps / 60)) : null
  return (
    <li className="grid grid-cols-[32px_minmax(0,1fr)_76px] items-center gap-3 border-line border-t py-2.5">
      {poster ? (
        <img src={poster} alt="" className="h-12 w-8 rounded object-cover" />
      ) : (
        <span className="h-12 w-8 rounded bg-glass" aria-hidden="true" />
      )}
      <div className="min-w-0">
        <b className="block truncate font-semibold text-[13px] text-ink">{task.name}</b>
        <div
          role="progressbar"
          aria-label={task.name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === null ? undefined : Math.round(progress)}
          className="mt-1.5 h-[3px] rounded-sm bg-[rgba(243,239,233,.12)]"
        >
          <i className="block h-full rounded-sm bg-in-flight" style={{ width: `${progress ?? 0}%` }} />
        </div>
      </div>
      <span className="text-right text-[12px] text-ink-2 tabular-nums leading-snug">
        {formatSpeed(task.downloadBps)}
        {minutes !== null ? (
          <>
            <br />
            {t('overviewEta', { count: minutes })}
          </>
        ) : null}
      </span>
    </li>
  )
}

function RecentSection() {
  const { t } = useTranslation()
  const titles = useRecentLibraryTitles(RECENT_TITLES)
  const recent = (titles.data?.items ?? []).filter((title) => title.media)
  if (!titles.isLoading && recent.length === 0) return null
  return (
    <AdminSection
      title={t('overviewRecent')}
      actions={
        <Link to="/films" className={adminButtonClass}>
          {t('overviewGoLibrary')}
        </Link>
      }
    >
      {titles.isLoading ? <Skeleton className="h-[126px] rounded-[10px]" /> : null}
      <ul className="flex gap-2.5 overflow-hidden">
        {recent.map((title) =>
          title.media ? (
            <li key={title.mediaKey} className="flex-none">
              <Link to={titlePath(title.media)} state={{ media: title.media }} title={title.media.title}>
                {title.media.posterUrl ? (
                  <img
                    src={title.media.posterUrl}
                    alt={title.media.title}
                    className="aspect-[2/3] w-[84px] rounded-[7px] object-cover"
                  />
                ) : (
                  <span className="grid aspect-[2/3] w-[84px] place-items-center rounded-[7px] bg-glass p-2 text-center text-[12px] text-ink-2 leading-snug">
                    {title.media.title}
                  </span>
                )}
              </Link>
            </li>
          ) : null,
        )}
      </ul>
    </AdminSection>
  )
}
