import {
  STORAGE_KINDS,
  STORAGE_SCAN_COLLECTION_TYPES,
  type StorageCredentialsInput,
  type StorageInput,
  type StorageKind,
  type StorageScanCollectionType,
  type StorageSummary,
} from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Database, FolderOpen, FolderSearch, LoaderCircle, Plus, RefreshCw, Star } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, ToolbarSpacer, ToolbarText } from '@/components/app-shell/page-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useStorages } from '@/hooks/use-storage-queries'
import {
  checkStorageHealth,
  createStorage,
  createStorageScan,
  deleteStorage,
  getStorage,
  listStorageScans,
  updateStorage,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type StorageFormState = {
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
  apiKey: string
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
    accessKeyId: '',
    secretAccessKey: '',
    apiKey: '',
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
  const [createForm, setCreateForm] = useState<StorageFormState>(() => createInitialForm('s3'))
  const [editForm, setEditForm] = useState<StorageFormState>(() => createInitialForm('s3'))

  useEffect(() => {
    if (storages.error) {
      toast.error(storages.error instanceof Error ? storages.error.message : t('storagesLoadFailed'))
    }
  }, [storages.error, t])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      const payload: StorageInput = {
        name: createForm.name.trim(),
        kind: createForm.kind,
        ...(createForm.endpoint.trim() ? { endpoint: createForm.endpoint.trim() } : {}),
        ...(createForm.bucket.trim() ? { bucket: createForm.bucket.trim() } : {}),
        ...(createForm.kind === 's3' ? { region: createForm.region.trim() || 'auto' } : {}),
        prefix: createForm.prefix.trim() || null,
        ...(createForm.kind === 's3' ? { forcePathStyle: createForm.forcePathStyle } : {}),
        isDefault: createForm.isDefault,
        isEnabled: createForm.isEnabled,
        credentials: buildCredentialsPayload(createForm),
      }
      await createStorage(payload)
      setCreateForm(createInitialForm('s3'))
      await queryClient.invalidateQueries({ queryKey: queryKeys.storages })
      setCreateOpen(false)
      toast.success(t('storageCreated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('storageCreateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId || !selectedEtag) return
    setSaving(true)
    try {
      const credentials = buildCredentialsPatch(editForm)
      const { item, etag } = await updateStorage(selectedId, selectedEtag, {
        name: editForm.name.trim(),
        ...(editForm.endpoint.trim() ? { endpoint: editForm.endpoint.trim() } : {}),
        ...(editForm.bucket.trim() ? { bucket: editForm.bucket.trim() } : {}),
        ...(editForm.kind === 's3' ? { region: editForm.region.trim() || 'auto' } : {}),
        prefix: editForm.prefix.trim() || null,
        ...(editForm.kind === 's3' ? { forcePathStyle: editForm.forcePathStyle } : {}),
        isDefault: editForm.isDefault,
        isEnabled: editForm.isEnabled,
        ...(credentials ? { credentials } : {}),
      })
      setSelectedEtag(etag)
      await queryClient.invalidateQueries({ queryKey: queryKeys.storages })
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

  return (
    <>
      <PageHeader
        title={t('storages')}
        meta={loading ? null : <PageHeaderCount>{items.length}</PageHeaderCount>}
        toolbar={
          <>
            <ToolbarText>{t('storagesDescription')}</ToolbarText>
            <ToolbarSpacer />
            <Button
              type="button"
              className="h-[34px] shrink-0 rounded-[10px]"
              onClick={() => {
                // The first storage is where every download goes, so it starts as the default.
                setCreateForm({ ...createInitialForm('s3'), isDefault: items.length === 0 })
                setCreateOpen(true)
              }}
            >
              <Plus data-icon="inline-start" />
              {t('addStorage')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('addStorage')}</SheetTitle>
              <SheetDescription>{t('addStorageDescription')}</SheetDescription>
            </SheetHeader>
            <StorageForm
              form={createForm}
              saving={saving}
              isEdit={false}
              submitLabel={t('addStorage')}
              onChange={setCreateForm}
              onSubmit={handleCreate}
            />
          </SheetContent>
        </Sheet>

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
                submitLabel={t('saveChanges')}
                onChange={setEditForm}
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

        {loading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardContent className="flex flex-col gap-3">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-4 w-72" />
              </CardContent>
            </Card>
          </div>
        ) : items.length === 0 ? (
          <Empty className="min-h-[240px] w-full border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Database />
              </EmptyMedia>
              <EmptyTitle>{t('noStorages')}</EmptyTitle>
              <EmptyDescription>{t('noStoragesDescription')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <TooltipProvider>
            <div className="grid gap-4 md:grid-cols-2">
              {items.map((item) => (
                <Card
                  key={item.id}
                  className="cursor-pointer transition-colors hover:bg-muted/30"
                  onClick={() => void openEdit(item)}
                >
                  <CardHeader>
                    <div className="flex items-start gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-muted/40">
                        <Database className="size-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <CardTitle className="flex items-center gap-2 text-base">
                          <span className="truncate">{item.name}</span>
                          {item.isDefault ? (
                            <Badge variant="outline" className="gap-1">
                              <Star className="size-3" />
                              {t('defaultStorage')}
                            </Badge>
                          ) : null}
                        </CardTitle>
                        <CardDescription className="truncate">{storageKindLabel(item.kind, t)}</CardDescription>
                      </div>
                    </div>
                    <CardAction className="flex items-center gap-2">
                      {item.isEnabled ? null : <Badge variant="secondary">{t('disabled')}</Badge>}
                      <StorageHealthBadge item={item} />
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/40 p-3 text-muted-foreground text-xs">
                      <FolderOpen className="size-4 shrink-0" />
                      <span className="min-w-0 truncate font-mono text-foreground">{formatStorageLocation(item)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={checkingId === item.id}
                        onClick={(event) => {
                          event.stopPropagation()
                          void handleHealthCheck(item.id)
                        }}
                      >
                        {checkingId === item.id ? (
                          <LoaderCircle data-icon="inline-start" className="animate-spin" />
                        ) : (
                          <RefreshCw data-icon="inline-start" />
                        )}
                        {t('checkConnection')}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={(event) => {
                          event.stopPropagation()
                          setScanning(item)
                        }}
                      >
                        <FolderSearch data-icon="inline-start" />
                        {t('scanToJellyfin')}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TooltipProvider>
        )}
        <StorageScanDialog storage={scanning} onClose={() => setScanning(null)} />
        <StorageScans storages={items} />
      </main>
    </>
  )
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

function StorageScans({ storages }: { storages: StorageSummary[] }) {
  const { t } = useTranslation()
  const scans = useQuery({
    queryKey: queryKeys.storageScans,
    queryFn: () => listStorageScans({ page: 1, pageSize: 10 }),
    refetchInterval: (query) =>
      query.state.data?.some((scan) => scan.status === 'queued' || scan.status === 'running') ? 3000 : false,
  })
  if (!scans.data?.length) return null
  const storageName = (id: string) => storages.find((storage) => storage.id === id)?.name ?? id

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('storageScans')}</CardTitle>
        <CardDescription>{t('storageScansDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2">
          {scans.data.map((scan) => (
            <li key={scan.id} className="grid gap-1 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{storageName(scan.storageId)}</span>
                <span className="truncate font-mono text-muted-foreground">/{scan.path}</span>
                <Badge variant="outline">{t(`storageScan_${scan.collectionType}`)}</Badge>
                <Badge variant={scan.status === 'failed' ? 'destructive' : 'secondary'}>
                  {t(`storageScanStatus_${scan.status}`)}
                </Badge>
                <span className="ml-auto text-muted-foreground text-xs">{dayjs(scan.createdAt).fromNow()}</span>
              </div>
              <div className="text-muted-foreground text-xs">
                {t('storageScanCounts', {
                  added: scan.addedCount,
                  updated: scan.updatedCount,
                  failed: scan.failedCount,
                })}
              </div>
              {scan.lastError ? <div className="truncate text-destructive text-xs">{scan.lastError}</div> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function StorageForm({
  form,
  saving,
  isEdit,
  submitLabel,
  onChange,
  onSubmit,
  footerExtra,
}: {
  form: StorageFormState
  saving: boolean
  isEdit: boolean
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
            onChange={(event) => onChange({ ...form, endpoint: event.target.value })}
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
        <Field label={t('storageApiKey')}>
          <Input
            type="password"
            value={form.apiKey}
            onChange={(event) => onChange({ ...form, apiKey: event.target.value })}
            placeholder={isEdit ? t('leaveBlankToKeep') : 'zpan_...'}
            required={!isEdit}
          />
        </Field>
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

function StorageHealthBadge({ item }: { item: StorageSummary }) {
  const { t } = useTranslation()
  const label =
    item.healthStatus === 'online'
      ? t('healthOnline')
      : item.healthStatus === 'offline'
        ? t('healthOffline')
        : t('healthUnknown')
  const checkedAt = item.healthCheckedAt ? dayjs(item.healthCheckedAt).fromNow() : t('neverChecked')
  const message = item.healthMessage || t('noHealthMessage')

  return (
    <Tooltip>
      <TooltipTrigger
        onClick={(event) => event.stopPropagation()}
        render={
          <Badge
            variant={item.healthStatus === 'online' ? 'outline' : 'secondary'}
            className={cn(item.healthStatus === 'offline' && 'text-destructive')}
          />
        }
      >
        <Activity />
        {label}
      </TooltipTrigger>
      <TooltipContent>{t('healthDetails', { checkedAt, message })}</TooltipContent>
    </Tooltip>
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

function FieldHint({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-muted-foreground text-xs">{children}</p>
}

function formatStorageLocation(item: StorageSummary): string {
  const prefix = item.prefix ? `/${item.prefix.replace(/^\/+|\/+$/gu, '')}` : ''
  if (item.kind === 's3') return `s3://${item.bucket}${prefix}`
  if (item.kind === 'zpan') return `${item.endpoint.replace(/^https?:\/\//u, '')}${prefix || '/'}`
  if (item.kind === 'google_drive') return `gdrive://${item.bucket || 'root'}${prefix}`
  return `onedrive://${item.bucket}${prefix}`
}

function buildCredentialsPayload(form: StorageFormState): StorageCredentialsInput {
  if (form.kind === 's3') {
    return {
      accessKeyId: form.accessKeyId.trim(),
      secretAccessKey: form.secretAccessKey.trim(),
    }
  }
  if (form.kind === 'zpan') {
    return { apiKey: form.apiKey.trim() }
  }
  if (form.kind === 'google_drive') {
    return {
      clientId: form.clientId.trim(),
      clientSecret: form.clientSecret.trim(),
      refreshToken: form.refreshToken.trim(),
    }
  }
  return {
    clientId: form.clientId.trim(),
    refreshToken: form.refreshToken.trim(),
    ...(form.clientSecret.trim() ? { clientSecret: form.clientSecret.trim() } : {}),
    ...(form.tenantId.trim() ? { tenantId: form.tenantId.trim() } : {}),
  }
}

function buildCredentialsPatch(form: StorageFormState): Partial<StorageCredentialsInput> | undefined {
  const patch: Partial<StorageCredentialsInput> = {}
  if (form.kind === 's3') {
    if (form.accessKeyId.trim()) patch.accessKeyId = form.accessKeyId.trim()
    if (form.secretAccessKey.trim()) patch.secretAccessKey = form.secretAccessKey.trim()
  } else if (form.kind === 'zpan') {
    if (form.apiKey.trim()) patch.apiKey = form.apiKey.trim()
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
  return {
    ...createInitialForm(item.kind),
    name: item.name,
    kind: item.kind,
    endpoint: item.endpoint,
    bucket: item.bucket,
    region: item.region,
    prefix: item.prefix ?? '',
    forcePathStyle: item.forcePathStyle,
    isDefault: item.isDefault,
    isEnabled: item.isEnabled,
  }
}
