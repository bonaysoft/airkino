import type { StorageScan, StorageUsage } from '@shared/types/library'
import type { StorageHealth, StorageSummary } from '@shared/types/storage'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { AddStorageWizard } from '@/components/admin/add-storage-wizard'
import { AdminGlyph, GlyphTile, STORAGE_GLYPHS } from '@/components/admin/admin-glyphs'
import {
  AdminBar,
  AdminMain,
  AdminSection,
  adminButtonClass,
  adminButtonLightClass,
  adminCardClass,
  CapacityBar,
  CapacityLegend,
  DotLabel,
  formatSize,
  formatSizeLike,
  fromNow,
  isRecentDay,
  spokenDay,
  storageCapacity,
} from '@/components/admin/admin-ui'
import { EditStorageSheet } from '@/components/admin/edit-storage-sheet'
import { StorageRoutingTab } from '@/components/admin/storage-routing-tab'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useProGate } from '@/features/license/pro-gate'
import { useStorageScans, useStorages, useStorageUsage, useUnidentifiedCounts } from '@/hooks/use-storage-queries'
import { checkStorageHealth, createStorageScan } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { StorageMatchWorkspace } from '@/routes/storage-match'

export function StoragesPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const storages = useStorages()
  const gate = useProGate()
  const items = storages.data ?? []
  const loading = storages.isLoading
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editStorage, setEditStorage] = useState<StorageSummary | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  const matching = searchParams.get('match') === '1'
  const tab = searchParams.get('tab') === 'routing' ? 'routing' : 'storages'
  const usage = useStorageUsage()
  const scans = useStorageScans()
  const unidentified = useUnidentifiedCounts()

  const startScan = useMutation({
    mutationFn: (storageId: string) => createStorageScan({ storageId }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.storageScans })
      toast.success(t('storageScanStarted'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('storageScanFailed')),
  })
  const scanRunning = scans.data?.some((scan) => scan.status === 'queued' || scan.status === 'running') ?? false

  const wasRunning = useRef(scanRunning)
  useEffect(() => {
    if (wasRunning.current && !scanRunning) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.scanFiles.root })
      void queryClient.invalidateQueries({ queryKey: queryKeys.storageUsage })
    }
    wasRunning.current = scanRunning
  }, [scanRunning, queryClient])

  useEffect(() => {
    if (storages.error) {
      toast.error(storages.error instanceof Error ? storages.error.message : t('storagesLoadFailed'))
    }
  }, [storages.error, t])

  function handleCreated(item: StorageSummary) {
    queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) => {
      const exists = current.some((entry) => entry.id === item.id)
      const next = exists
        ? current.map((entry) =>
            entry.id === item.id ? item : item.isDefault ? { ...entry, isDefault: false } : entry,
          )
        : [...current.map((entry) => (item.isDefault ? { ...entry, isDefault: false } : entry)), item]
      return next
    })
    void queryClient.invalidateQueries({ queryKey: queryKeys.storages })
    void queryClient.invalidateQueries({ queryKey: queryKeys.storageUsage })
  }

  function handleUpdated(item: StorageSummary) {
    queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) =>
      current.map((entry) => (entry.id === item.id ? item : item.isDefault ? { ...entry, isDefault: false } : entry)),
    )
    void queryClient.invalidateQueries({ queryKey: queryKeys.storages })
    void queryClient.invalidateQueries({ queryKey: queryKeys.storageUsage })
    void queryClient.invalidateQueries({ queryKey: queryKeys.storageRouting })
  }

  function handleDeleted(storageId: string) {
    queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) =>
      current.filter((item) => item.id !== storageId),
    )
    setEditStorage(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.storageRouting })
  }

  function applyHealth(id: string, payload: StorageHealth) {
    queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) =>
      current.map((item) =>
        item.id === id
          ? {
              ...item,
              healthStatus: payload.status,
              healthMessage: payload.message,
              healthCheckedAt: payload.checkedAt,
            }
          : item,
      ),
    )
  }

  async function handleHealthCheck(id: string) {
    setCheckingId(id)
    try {
      const payload = await checkStorageHealth(id)
      applyHealth(id, payload)
      toast.success(t('storageHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  function openEdit(item: StorageSummary) {
    setEditStorage(item)
    setEditOpen(true)
  }

  function openCreate() {
    if (!gate.allowsMore('storages')) return
    setCreateOpen(true)
  }

  if (matching) return <StorageMatchWorkspace storages={items} />

  return (
    <>
      <AdminBar
        title={t('navAdminStorages')}
        tabs={[
          { label: t('storagesTabList'), to: '?tab=storages', current: tab === 'storages' },
          { label: t('storagesTabRouting'), to: '?tab=routing', current: tab === 'routing' },
        ]}
      />
      {gate.dialog}
      <AdminMain>
        <AddStorageWizard
          open={createOpen}
          existingCount={items.length}
          onOpenChange={setCreateOpen}
          onCreated={handleCreated}
          onScanCreated={(storage) => startScan.mutate(storage.id)}
          onEditCreated={(storage) => openEdit(storage)}
          onCreateError={(error) => {
            if (!gate.explains(error)) return false
            setCreateOpen(false)
            return true
          }}
        />

        <EditStorageSheet
          storage={editStorage}
          open={editOpen}
          onOpenChange={setEditOpen}
          onUpdated={handleUpdated}
          onDeleted={handleDeleted}
          onHealthChecked={applyHealth}
        />

        {tab === 'routing' ? (
          <StorageRoutingTab storages={items} loadingStorages={loading} />
        ) : (
          <AdminSection
            title={t('storages')}
            actions={
              items.length > 0 ? (
                <button type="button" className={adminButtonLightClass} onClick={openCreate}>
                  <AdminGlyph name="plus" />
                  {t('addStorage')}
                </button>
              ) : null
            }
          >
            {loading ? (
              <Skeleton className="h-[220px] rounded-2xl" />
            ) : items.length === 0 ? (
              <div className={cn(adminCardClass, 'flex flex-col items-start gap-3 sm:flex-row sm:items-center')}>
                <GlyphTile name="db" />
                <div className="min-w-0 flex-1">
                  <b className="block font-semibold text-[16px] text-ink">{t('noStorages')}</b>
                  <p className="mt-1 text-[13px] text-ink-3 leading-normal">{t('noStoragesDescription')}</p>
                </div>
                <button type="button" className={adminButtonLightClass} onClick={openCreate}>
                  <AdminGlyph name="plus" />
                  {t('addStorage')}
                </button>
              </div>
            ) : (
              <div className="grid gap-3.5">
                {items.map((item) => (
                  <StorageCard
                    key={item.id}
                    item={item}
                    usage={usage.data?.storages.find((report) => report.storageId === item.id)}
                    scan={scans.data?.find((scan) => scan.storageId === item.id)}
                    unidentified={unidentified.data?.[item.id] ?? 0}
                    checking={checkingId === item.id}
                    starting={startScan.isPending && startScan.variables === item.id}
                    onCheck={() => void handleHealthCheck(item.id)}
                    onEdit={() => openEdit(item)}
                    onScan={() => startScan.mutate(item.id)}
                  />
                ))}
              </div>
            )}
          </AdminSection>
        )}
      </AdminMain>
    </>
  )
}

function StorageCard({
  item,
  usage,
  scan,
  unidentified,
  checking,
  starting,
  onCheck,
  onEdit,
  onScan,
}: {
  item: StorageSummary
  usage: StorageUsage | undefined
  scan: StorageScan | undefined
  unidentified: number
  checking: boolean
  starting: boolean
  onCheck: () => void
  onEdit: () => void
  onScan: () => void
}) {
  const { t, i18n } = useTranslation()
  const capacity = storageCapacity(usage)
  const scanning = starting || scan?.status === 'queued' || scan?.status === 'running'
  return (
    <article aria-label={item.name} className={cn(adminCardClass, !item.isEnabled && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-3.5">
        <GlyphTile name={STORAGE_GLYPHS[item.kind]} />
        <div className="min-w-0 flex-1">
          <b className="block truncate font-semibold text-[17px] text-ink">{item.name}</b>
          <small className="mt-[3px] block truncate text-[13px] text-ink-3">{storageSubtitle(item, t)}</small>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {capacity.nearlyFull ? (
            <DotLabel tone="warn">{t('storageNearlyFull')}</DotLabel>
          ) : (
            <StorageHealthBadge item={item} checking={checking} language={i18n.language} />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button type="button" aria-label={t('storageMore', { name: item.name })} className={adminButtonClass}>
                  <AdminGlyph name="more" />
                </button>
              }
            />
            <DropdownMenuContent align="end" sideOffset={6} className="w-[180px] rounded-xl p-1.5">
              <DropdownMenuItem disabled={checking} onClick={onCheck}>
                <AdminGlyph name="refresh" />
                {t('checkConnection')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onEdit}>
                <AdminGlyph name="edit" />
                {t('editStorage')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <CapacityBar usage={usage} className="mt-[18px]" />
      <div className="mt-2 flex flex-wrap justify-between gap-x-4 text-[13px] text-ink-2 tabular-nums">
        <span className={cn(capacity.nearlyFull && 'text-in-flight')}>
          {capacity.nearlyFull && capacity.ratio !== null && capacity.totalBytes !== null
            ? t('capacityUsedPercent', {
                used: formatSizeLike(capacity.usedBytes, capacity.totalBytes),
                percent: Math.round(capacity.ratio * 100),
              })
            : t('capacityUsed', {
                used:
                  capacity.totalBytes === null
                    ? formatSize(capacity.usedBytes)
                    : formatSizeLike(capacity.usedBytes, capacity.totalBytes),
              })}
        </span>
        <span>
          {capacity.totalBytes === null || capacity.freeBytes === null
            ? t('capacityNoQuota')
            : t('capacityTotalFree', {
                total: formatSize(capacity.totalBytes),
                free: formatSize(capacity.freeBytes),
              })}
        </span>
      </div>
      <CapacityLegend usage={usage} sizes />
      <div className="mt-4 flex flex-wrap items-center gap-3.5 border-line border-t pt-3.5 text-[13px] text-ink-3">
        <AdminGlyph name={unidentified > 0 || scan?.status === 'failed' ? 'alert' : 'refresh'} />
        <span className="min-w-0 flex-1">
          {scan ? scanLine(scan, unidentified, t, i18n.language) : t('storageNeverScanned')}
          {unidentified > 0 && scan?.status !== 'queued' && scan?.status !== 'running' ? (
            <>
              {' · '}
              <b className="font-semibold text-ink">{t('storageUnidentified', { count: unidentified })}</b>
            </>
          ) : null}
        </span>
        <span className="ml-auto flex gap-2">
          {unidentified > 0 ? (
            <Link to={`/admin/storages?match=1&storage=${item.id}`} className={adminButtonLightClass}>
              {t('storageGoMatch')}
            </Link>
          ) : null}
          <button type="button" className={adminButtonClass} disabled={!item.isEnabled || scanning} onClick={onScan}>
            {scanning ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
            {scanning ? t('storageScanning') : t('storageScan')}
          </button>
        </span>
      </div>
    </article>
  )
}

function storageSubtitle(item: StorageSummary, t: (key: string) => string): string {
  const location = item.kind === 'google_drive' ? item.folderPath : item.prefix
  const parts = [location ? `/${location.replace(/^\/+|\/+$/gu, '')}` : '/']
  if (item.isDefault) parts.push(t('storageDefaultRole'))
  if (!item.isEnabled) parts.push(t('disabled'))
  return parts.join(' · ')
}

function StorageHealthBadge({
  item,
  checking,
  language,
}: {
  item: StorageSummary
  checking: boolean
  language: string
}) {
  const { t } = useTranslation()
  if (checking) return <DotLabel tone="off">{t('storageChecking')}</DotLabel>
  const when = item.healthCheckedAt ? fromNow(item.healthCheckedAt, language) : null
  if (item.healthStatus === 'online') {
    return <DotLabel tone="ok">{when ? t('storageHealthyAt', { when }) : t('storageHealthy')}</DotLabel>
  }
  if (item.healthStatus === 'offline') {
    return (
      <span title={item.healthMessage ?? undefined}>
        <DotLabel tone="warn">{when ? t('storageUnreachableAt', { when }) : t('storageUnreachable')}</DotLabel>
      </span>
    )
  }
  return <DotLabel tone="off">{t('storageNotChecked')}</DotLabel>
}

function scanLine(
  scan: StorageScan,
  unidentified: number,
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string,
): string {
  if (scan.status === 'queued' || scan.status === 'running') return t('storageScanRunning')
  const at = scan.finishedAt ?? scan.createdAt
  const when = isRecentDay(at)
    ? t('storageScannedOn', { day: spokenDay(at, t, language) })
    : t('storageScannedLast', { day: spokenDay(at, t, language) })
  if (scan.status === 'failed') return t('storageScanFailedLine', { when, error: scan.lastError ?? '' })
  const count = scan.addedCount + scan.updatedCount
  const line = t('storageScanDoneLine', { when, count, number: count.toLocaleString('en-US') })
  return unidentified === 0 && count > 0 ? `${line} · ${t('storageAllIdentified')}` : line
}
