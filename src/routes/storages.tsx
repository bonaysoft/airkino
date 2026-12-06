import {
  STORAGE_SCAN_COLLECTION_TYPES,
  type StorageScan,
  type StorageScanCollectionType,
  type StorageUsage,
} from '@shared/types/library'
import {
  STORAGE_KINDS,
  type StorageCredentialsInput,
  type StorageKind,
  type StorageSummary,
} from '@shared/types/storage'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FolderSearch, LoaderCircle } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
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
import { type CapacityUnit, capacityBytesToInput, parseCapacityInput } from '@/components/admin/storage-presets'
import { authorizeZpan, ZpanAuthorizationCancelled } from '@/components/admin/zpan-authorization'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useProGate } from '@/features/license/pro-gate'
import { useStorageScans, useStorages, useStorageUsage, useUnidentifiedFiles } from '@/hooks/use-storage-queries'
import { checkStorageHealth, createStorageScan, deleteStorage, getStorage, updateStorage } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { StorageMatchWorkspace } from '@/routes/storage-match'

type StorageFormState = {
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string
  capacityLimit: string
  capacityUnit: CapacityUnit
  accessKeyId: string
  secretAccessKey: string
  /** ZPan: a sealed authorization from re-authorizing; empty keeps the stored one. */
  zpanAuthorization: string
  clientId: string
  clientSecret: string
  refreshToken: string
  tenantId: string
  forcePathStyle: boolean
  isDefault: boolean
  isEnabled: boolean
}

const DEFAULT_FORM_BY_KIND: Record<StorageKind, Pick<StorageFormState, 'endpoint' | 'bucket' | 'region'>> = {
  s3: { endpoint: 'https://s3.us-east-1.amazonaws.com', bucket: '', region: 'auto' },
  zpan: { endpoint: 'https://drive.zpan.space', bucket: 'default', region: 'auto' },
  google_drive: { endpoint: 'https://www.googleapis.com', bucket: 'root', region: 'auto' },
  onedrive: { endpoint: 'https://graph.microsoft.com', bucket: 'me/drive', region: 'auto' },
}

function createInitialForm(kind: StorageKind = 's3'): StorageFormState {
  const defaults = DEFAULT_FORM_BY_KIND[kind]
  return {
    name: '',
    kind,
    endpoint: defaults.endpoint,
    bucket: defaults.bucket,
    region: defaults.region,
    prefix: '',
    capacityLimit: '',
    capacityUnit: 'GB',
    accessKeyId: '',
    secretAccessKey: '',
    zpanAuthorization: '',
    clientId: '',
    clientSecret: '',
    refreshToken: '',
    tenantId: '',
    forcePathStyle: true,
    isDefault: false,
    isEnabled: true,
  }
}

export function StoragesPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const storages = useStorages()
  const gate = useProGate()
  const items = storages.data ?? []
  const loading = storages.isLoading
  const [saving, setSaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedEtag, setSelectedEtag] = useState<string | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [scanning, setScanning] = useState<StorageSummary | null>(null)
  const [editForm, setEditForm] = useState<StorageFormState>(() => createInitialForm('s3'))
  const [editCapacityError, setEditCapacityError] = useState<string | null>(null)
  const [searchParams] = useSearchParams()
  const matching = searchParams.get('match') === '1'
  const usage = useStorageUsage()
  const scans = useStorageScans()
  const unidentified = useUnidentifiedFiles()
  const scanRunning = scans.data?.some((scan) => scan.status === 'queued' || scan.status === 'running') ?? false

  // A finished scan changes what fills the storages and which files wait for a match.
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

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId || !selectedEtag) return
    let capacityBytes: number | null | undefined
    if (editForm.kind === 's3') {
      const parsed = parseCapacityInput(editForm.capacityLimit, editForm.capacityUnit)
      if (!parsed.valid) {
        setEditCapacityError(t('storageCapacityLimitInvalid'))
        return
      }
      capacityBytes = parsed.bytes
    }
    setEditCapacityError(null)
    setSaving(true)
    try {
      const credentials = buildCredentialsPatch(editForm)
      const { item, etag } = await updateStorage(selectedId, selectedEtag, {
        name: editForm.name.trim(),
        ...(editForm.endpoint.trim() ? { endpoint: editForm.endpoint.trim() } : {}),
        ...(editForm.bucket.trim() ? { bucket: editForm.bucket.trim() } : {}),
        ...(editForm.kind === 's3' ? { region: editForm.region.trim() || 'auto' } : {}),
        prefix: editForm.prefix.trim() || null,
        ...(editForm.kind === 's3' ? { capacityBytes } : {}),
        ...(editForm.kind === 's3' ? { forcePathStyle: editForm.forcePathStyle } : {}),
        isDefault: editForm.isDefault,
        isEnabled: editForm.isEnabled,
        ...(credentials ? { credentials } : {}),
      })
      setSelectedEtag(etag)
      await queryClient.invalidateQueries({ queryKey: queryKeys.storages })
      void queryClient.invalidateQueries({ queryKey: queryKeys.storageUsage })
      queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) =>
        current.map((entry) => (entry.id === item.id ? item : item.isDefault ? { ...entry, isDefault: false } : entry)),
      )
      setEditOpen(false)
      toast.success(t('storageUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteSelected() {
    if (!selectedId) return
    try {
      await deleteStorage(selectedId, selectedEtag ?? undefined)
      queryClient.setQueryData<StorageSummary[]>(queryKeys.storages, (current = []) =>
        current.filter((item) => item.id !== selectedId),
      )
      setEditOpen(false)
      setSelectedId(null)
      setSelectedEtag(null)
      toast.success(t('storageDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageDeleteFailed'))
    }
  }

  async function handleHealthCheck(id: string) {
    setCheckingId(id)
    try {
      const payload = await checkStorageHealth(id)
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
      toast.success(t('storageHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  async function openEdit(item: StorageSummary) {
    setSelectedId(item.id)
    setEditOpen(true)
    setEditing(true)
    setEditCapacityError(null)
    setEditForm(fromSummary(item))
    try {
      const { item: latest, etag } = await getStorage(item.id)
      setSelectedEtag(etag)
      setEditForm(fromSummary(latest))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storagesLoadFailed'))
    } finally {
      setEditing(false)
    }
  }

  function openCreate() {
    // Adding past Community's storage limit explains that it needs Pro instead (ADR 0010).
    if (!gate.allowsMore('storages')) return
    setCreateOpen(true)
  }

  if (matching) return <StorageMatchWorkspace storages={items} />

  return (
    <>
      <AdminBar title={t('navAdminStorages')} />
      {gate.dialog}
      <AdminMain>
        <AddStorageWizard
          open={createOpen}
          existingCount={items.length}
          onOpenChange={setCreateOpen}
          onCreated={handleCreated}
          onScanCreated={(storage) => setScanning(storage)}
          onEditCreated={(storage) => void openEdit(storage)}
          onCreateError={(error) => {
            if (!gate.explains(error)) return false
            setCreateOpen(false)
            return true
          }}
        />

        <Sheet open={editOpen} onOpenChange={setEditOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('editStorage')}</SheetTitle>
              <SheetDescription>{t('editStorageDescription')}</SheetDescription>
            </SheetHeader>
            {editing ? (
              <div className="flex flex-col gap-3 p-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : (
              <StorageForm
                form={editForm}
                saving={saving}
                isEdit
                capacityError={editCapacityError}
                submitLabel={t('saveChanges')}
                onChange={(next) => {
                  setEditCapacityError(null)
                  setEditForm(next)
                }}
                onSubmit={handleUpdate}
                footerExtra={
                  <ConfirmDeleteButton
                    label={t('delete')}
                    title={t('deleteConfirmTitle')}
                    description={t('deleteStorageConfirmDescription', { name: editForm.name })}
                    onConfirm={handleDeleteSelected}
                  />
                }
              />
            )}
          </SheetContent>
        </Sheet>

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
                  unidentified={unidentified.data?.filter((file) => file.storageId === item.id).length ?? 0}
                  checking={checkingId === item.id}
                  onCheck={() => void handleHealthCheck(item.id)}
                  onEdit={() => void openEdit(item)}
                  onScan={() => setScanning(item)}
                />
              ))}
            </div>
          )}
        </AdminSection>
        <StorageScanDialog storage={scanning} onClose={() => setScanning(null)} />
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
  onCheck,
  onEdit,
  onScan,
}: {
  item: StorageSummary
  usage: StorageUsage | undefined
  scan: StorageScan | undefined
  unidentified: number
  checking: boolean
  onCheck: () => void
  onEdit: () => void
  onScan: () => void
}) {
  const { t, i18n } = useTranslation()
  const capacity = storageCapacity(usage)
  const scanning = scan?.status === 'queued' || scan?.status === 'running'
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
            <StorageHealth item={item} checking={checking} language={i18n.language} />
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

/** `/Airkino · 主存储，新内容默认存这里`: the folder a storage keeps media in, and its role. */
function storageSubtitle(item: StorageSummary, t: (key: string) => string): string {
  const parts = [item.prefix ? `/${item.prefix.replace(/^\/+|\/+$/gu, '')}` : '/']
  if (item.isDefault) parts.push(t('storageDefaultRole'))
  if (!item.isEnabled) parts.push(t('disabled'))
  return parts.join(' · ')
}

/** The connection as last checked: `连接正常 · 5 分钟前检查`. */
function StorageHealth({ item, checking, language }: { item: StorageSummary; checking: boolean; language: string }) {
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

/** The latest scan of a storage in one line: when, what it imported, and whether it failed. */
function scanLine(
  scan: StorageScan,
  unidentified: number,
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string,
): string {
  if (scan.status === 'queued' || scan.status === 'running') return t('storageScanRunning', { path: `/${scan.path}` })
  const at = scan.finishedAt ?? scan.createdAt
  const when = isRecentDay(at)
    ? t('storageScannedOn', { day: spokenDay(at, t, language) })
    : t('storageScannedLast', { day: spokenDay(at, t, language) })
  if (scan.status === 'failed') return t('storageScanFailedLine', { when, error: scan.lastError ?? '' })
  const count = scan.addedCount + scan.updatedCount
  const line = t('storageScanDoneLine', { when, count, number: count.toLocaleString('en-US') })
  return unidentified === 0 && count > 0 ? `${line} · ${t('storageAllIdentified')}` : line
}

function StorageScanDialog({ storage, onClose }: { storage: StorageSummary | null; onClose: () => void }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [path, setPath] = useState('')
  const [collectionType, setCollectionType] = useState<StorageScanCollectionType>('movies')

  useEffect(() => {
    if (storage) {
      setPath('')
      setCollectionType('movies')
    }
  }, [storage])

  const start = useMutation({
    mutationFn: () => createStorageScan({ storageId: storage?.id ?? '', path, collectionType }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.storageScans })
      toast.success(t('storageScanStarted'))
      onClose()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('storageScanFailed')),
  })

  return (
    <Dialog open={storage !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('scanToJellyfin')}</DialogTitle>
          <DialogDescription>{t('storageScanDescription', { name: storage?.name ?? '' })}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            start.mutate()
          }}
        >
          <Field label={t('storageScanPath')}>
            <Input value={path} onChange={(event) => setPath(event.target.value)} placeholder="Movies" />
          </Field>
          <Field label={t('storageScanCollectionType')}>
            <Select
              value={collectionType}
              onValueChange={(value) => setCollectionType(value as StorageScanCollectionType)}
            >
              <SelectTrigger className="w-full">
                <SelectValue>{t(`storageScan_${collectionType}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {STORAGE_SCAN_COLLECTION_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`storageScan_${type}`)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={start.isPending}>
              {start.isPending ? <LoaderCircle className="animate-spin" /> : <FolderSearch />}
              {t('startScan')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function StorageForm({
  form,
  saving,
  isEdit,
  capacityError,
  submitLabel,
  onChange,
  onSubmit,
  footerExtra,
}: {
  form: StorageFormState
  saving: boolean
  isEdit: boolean
  capacityError?: string | null
  submitLabel: string
  onChange: (next: StorageFormState) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  footerExtra?: ReactNode
}) {
  const { t } = useTranslation()

  function handleKindChange(nextKind: StorageKind) {
    const defaults = DEFAULT_FORM_BY_KIND[nextKind]
    onChange({
      ...createInitialForm(nextKind),
      name: form.name,
      prefix: form.prefix,
      isDefault: form.isDefault,
      isEnabled: form.isEnabled,
      endpoint: defaults.endpoint,
      bucket: defaults.bucket,
      region: defaults.region,
    })
  }

  return (
    <form className="flex flex-col gap-4 p-4" onSubmit={onSubmit}>
      <Field label={t('storageKind')}>
        <Select
          value={form.kind}
          disabled={isEdit}
          onValueChange={(value) => {
            if (value) handleKindChange(value as StorageKind)
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue>{storageKindLabel(form.kind, t)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {STORAGE_KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {storageKindLabel(kind, t)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>

      <Field label={t('storageName')}>
        <Input
          value={form.name}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
          placeholder={storageNamePlaceholder(form.kind)}
          required
        />
      </Field>

      {form.kind === 's3' || form.kind === 'zpan' ? (
        <Field label={t('endpoint')}>
          <Input
            type="url"
            value={form.endpoint}
            // A ZPan authorization is for one address; another address needs its own.
            onChange={(event) => onChange({ ...form, endpoint: event.target.value, zpanAuthorization: '' })}
            placeholder={DEFAULT_FORM_BY_KIND[form.kind].endpoint}
            required
          />
        </Field>
      ) : null}

      {form.kind === 's3' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('storageBucket')}>
            <Input
              value={form.bucket}
              onChange={(event) => onChange({ ...form, bucket: event.target.value })}
              placeholder="airkino-media"
              required
            />
          </Field>
          <Field label={t('storageRegion')}>
            <Input
              value={form.region}
              onChange={(event) => onChange({ ...form, region: event.target.value })}
              placeholder="auto"
              required
            />
          </Field>
        </div>
      ) : null}

      {form.kind === 'google_drive' ? (
        <Field label={t('storageFolderId')}>
          <Input
            value={form.bucket}
            onChange={(event) => onChange({ ...form, bucket: event.target.value })}
            placeholder="root"
          />
          <FieldHint>{t('storageFolderIdHint')}</FieldHint>
        </Field>
      ) : null}

      {form.kind === 'onedrive' ? (
        <Field label={t('storageDrivePath')}>
          <Input
            value={form.bucket}
            onChange={(event) => onChange({ ...form, bucket: event.target.value })}
            placeholder="me/drive"
          />
        </Field>
      ) : null}

      {form.kind !== 'google_drive' ? (
        <Field label={t('storagePrefix')}>
          <Input
            value={form.prefix}
            onChange={(event) => onChange({ ...form, prefix: event.target.value })}
            placeholder="media/"
          />
          <FieldHint>{t('storagePrefixHint')}</FieldHint>
        </Field>
      ) : null}

      {form.kind === 's3' ? (
        <Field label={t('storageCapacityLimit')}>
          <div className="flex gap-2">
            <Input
              aria-label={t('storageCapacityLimit')}
              type="number"
              min="0"
              step="any"
              value={form.capacityLimit}
              onChange={(event) => onChange({ ...form, capacityLimit: event.target.value })}
              placeholder={t('storageCapacityLimitPlaceholder')}
              className="flex-1"
            />
            <Select
              value={form.capacityUnit}
              onValueChange={(value) => {
                if (value === 'GB' || value === 'TB') {
                  onChange({ ...form, capacityUnit: value as CapacityUnit })
                }
              }}
            >
              <SelectTrigger aria-label={t('storageCapacityUnit')} className="w-24 shrink-0">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="GB">GB</SelectItem>
                  <SelectItem value="TB">TB</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <FieldHint>{t('storageCapacityLimitHint')}</FieldHint>
          {capacityError ? <p className="mt-1.5 text-destructive text-xs">{capacityError}</p> : null}
        </Field>
      ) : null}

      {form.kind === 's3' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('storageAccessKeyId')}>
            <Input
              value={form.accessKeyId}
              onChange={(event) => onChange({ ...form, accessKeyId: event.target.value })}
              placeholder={isEdit ? t('leaveBlankToKeep') : 'AKIA...'}
              required={!isEdit}
            />
          </Field>
          <Field label={t('storageSecretAccessKey')}>
            <Input
              type="password"
              value={form.secretAccessKey}
              onChange={(event) => onChange({ ...form, secretAccessKey: event.target.value })}
              placeholder={isEdit ? t('leaveBlankToKeep') : '••••••••'}
              required={!isEdit}
            />
          </Field>
        </div>
      ) : null}

      {form.kind === 'zpan' ? (
        <ZpanAuthorizationField
          endpoint={form.endpoint}
          authorized={Boolean(form.zpanAuthorization) || isEdit}
          reauthorized={Boolean(form.zpanAuthorization)}
          onAuthorized={(zpanAuthorization) => onChange({ ...form, zpanAuthorization })}
        />
      ) : null}

      {form.kind === 'google_drive' || form.kind === 'onedrive' ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('storageClientId')}>
              <Input
                value={form.clientId}
                onChange={(event) => onChange({ ...form, clientId: event.target.value })}
                placeholder={isEdit ? t('leaveBlankToKeep') : 'OAuth Client ID'}
                required={!isEdit}
              />
            </Field>
            <Field label={t('storageClientSecret')}>
              <Input
                type="password"
                value={form.clientSecret}
                onChange={(event) => onChange({ ...form, clientSecret: event.target.value })}
                placeholder={isEdit ? t('leaveBlankToKeep') : '••••••••'}
                required={!isEdit && form.kind === 'google_drive'}
              />
            </Field>
          </div>
          <Field label={t('storageRefreshToken')}>
            <Input
              type="password"
              value={form.refreshToken}
              onChange={(event) => onChange({ ...form, refreshToken: event.target.value })}
              placeholder={isEdit ? t('leaveBlankToKeep') : '1//...'}
              required={!isEdit}
            />
          </Field>
          {form.kind === 'onedrive' ? (
            <Field label={t('storageTenantId')}>
              <Input
                value={form.tenantId}
                onChange={(event) => onChange({ ...form, tenantId: event.target.value })}
                placeholder={isEdit ? t('leaveBlankToKeep') : 'common'}
              />
            </Field>
          ) : null}
        </>
      ) : null}

      <div className="flex flex-wrap gap-6 pt-1">
        {form.kind === 's3' ? (
          <div className="flex items-center gap-2 text-sm">
            <Switch
              id="storage-force-path-style"
              checked={form.forcePathStyle}
              onCheckedChange={(checked) => onChange({ ...form, forcePathStyle: checked })}
            />
            <label htmlFor="storage-force-path-style">{t('storageForcePathStyle')}</label>
          </div>
        ) : null}
        <div className="flex items-center gap-2 text-sm">
          <Switch
            id="storage-is-default"
            checked={form.isDefault}
            onCheckedChange={(checked) => onChange({ ...form, isDefault: checked })}
          />
          <label htmlFor="storage-is-default">{t('defaultStorage')}</label>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Switch
            id="storage-is-enabled"
            checked={form.isEnabled}
            onCheckedChange={(checked) => onChange({ ...form, isEnabled: checked })}
          />
          <label htmlFor="storage-is-enabled">{t('enabled')}</label>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 pt-2">
        <div>{footerExtra}</div>
        <Button type="submit" disabled={saving}>
          {saving ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function Field({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div>
      <span className="mb-1.5 block font-medium text-muted-foreground text-xs uppercase tracking-[0.08em]">
        {label}
      </span>
      {children}
    </div>
  )
}

/** Opens ZPan's consent popup; the authorization it returns is saved with the form. */
function ZpanAuthorizationField({
  endpoint,
  authorized,
  reauthorized,
  onAuthorized,
}: {
  endpoint: string
  authorized: boolean
  reauthorized: boolean
  onAuthorized: (authorization: string) => void
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function authorize() {
    setError(null)
    setPending(true)
    try {
      onAuthorized((await authorizeZpan(endpoint.trim())).authorization)
    } catch (cause) {
      if (!(cause instanceof ZpanAuthorizationCancelled)) {
        setError(cause instanceof Error ? cause.message : t('storageHealthCheckFailed'))
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <Field label={t('storageWizardAuthorizeZpan')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground text-sm">
          {pending
            ? t('storageWizardZpanAuthorizing')
            : authorized
              ? t('storageWizardAuthorized')
              : t('storageWizardZpanAuthorizeDesc')}
        </span>
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={authorize}>
          {authorized ? t('storageWizardReauthorize') : t('storageWizardAuthorizeAction')}
        </Button>
      </div>
      {reauthorized ? <FieldHint>{t('storageZpanReauthorizeHint')}</FieldHint> : null}
      {error ? <p className="mt-1.5 text-destructive text-xs">{error}</p> : null}
    </Field>
  )
}

function FieldHint({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-muted-foreground text-xs">{children}</p>
}

function buildCredentialsPatch(form: StorageFormState): Partial<StorageCredentialsInput> | undefined {
  const patch: Partial<StorageCredentialsInput> = {}
  if (form.kind === 's3') {
    if (form.accessKeyId.trim()) patch.accessKeyId = form.accessKeyId.trim()
    if (form.secretAccessKey.trim()) patch.secretAccessKey = form.secretAccessKey.trim()
  } else if (form.kind === 'zpan') {
    if (form.zpanAuthorization) patch.authorization = form.zpanAuthorization
  } else if (form.kind === 'google_drive') {
    if (form.clientId.trim()) patch.clientId = form.clientId.trim()
    if (form.clientSecret.trim()) patch.clientSecret = form.clientSecret.trim()
    if (form.refreshToken.trim()) patch.refreshToken = form.refreshToken.trim()
  } else {
    if (form.clientId.trim()) patch.clientId = form.clientId.trim()
    if (form.clientSecret.trim()) patch.clientSecret = form.clientSecret.trim()
    if (form.refreshToken.trim()) patch.refreshToken = form.refreshToken.trim()
    if (form.tenantId.trim()) patch.tenantId = form.tenantId.trim()
  }
  return Object.keys(patch).length > 0 ? patch : undefined
}

function storageKindLabel(kind: StorageKind, t: (key: string) => string): string {
  if (kind === 's3') return t('storageKindS3')
  if (kind === 'zpan') return t('storageKindZpan')
  if (kind === 'google_drive') return t('storageKindGoogleDrive')
  return t('storageKindOneDrive')
}

function storageNamePlaceholder(kind: StorageKind): string {
  if (kind === 's3') return 'My S3 Bucket'
  if (kind === 'zpan') return 'My ZPan Drive'
  if (kind === 'google_drive') return 'My Google Drive'
  return 'My OneDrive'
}

function fromSummary(item: StorageSummary): StorageFormState {
  const capacity = capacityBytesToInput(item.capacityBytes)
  return {
    ...createInitialForm(item.kind),
    name: item.name,
    kind: item.kind,
    endpoint: item.endpoint,
    bucket: item.bucket,
    region: item.region,
    prefix: item.prefix ?? '',
    capacityLimit: capacity.value,
    capacityUnit: capacity.unit,
    forcePathStyle: item.forcePathStyle,
    isDefault: item.isDefault,
    isEnabled: item.isEnabled,
  }
}
