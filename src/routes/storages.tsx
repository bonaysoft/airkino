import type { StorageInput, StorageSummary } from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Database, LoaderCircle, Plus, RefreshCw, Star, Trash2 } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useStorages } from '@/hooks/use-storage-queries'
import { checkStorageHealth, createStorage, deleteStorage, getStorage, updateStorage } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type StorageFormState = {
  name: string
  endpoint: string
  bucket: string
  region: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
  forcePathStyle: boolean
  isDefault: boolean
  isEnabled: boolean
}

const initialForm: StorageFormState = {
  name: '',
  endpoint: 'https://s3.us-east-1.amazonaws.com',
  bucket: '',
  region: 'auto',
  prefix: '',
  accessKeyId: '',
  secretAccessKey: '',
  forcePathStyle: true,
  isDefault: false,
  isEnabled: true,
}

export function StoragesPage() {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
      <StoragesPanel />
    </main>
  )
}

export function StoragesPanel({ framed = false }: { framed?: boolean }) {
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
  const [createForm, setCreateForm] = useState<StorageFormState>(initialForm)
  const [editForm, setEditForm] = useState<StorageFormState>(initialForm)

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
        kind: 's3',
        endpoint: createForm.endpoint.trim(),
        bucket: createForm.bucket.trim(),
        region: createForm.region.trim() || 'auto',
        prefix: createForm.prefix.trim() || null,
        forcePathStyle: createForm.forcePathStyle,
        isDefault: createForm.isDefault,
        isEnabled: createForm.isEnabled,
        credentials: {
          accessKeyId: createForm.accessKeyId.trim(),
          secretAccessKey: createForm.secretAccessKey.trim(),
        },
      }
      await createStorage(payload)
      setCreateForm(initialForm)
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
      const credentials =
        editForm.accessKeyId.trim() || editForm.secretAccessKey.trim()
          ? {
              ...(editForm.accessKeyId.trim() ? { accessKeyId: editForm.accessKeyId.trim() } : {}),
              ...(editForm.secretAccessKey.trim() ? { secretAccessKey: editForm.secretAccessKey.trim() } : {}),
            }
          : undefined
      const { item, etag } = await updateStorage(selectedId, selectedEtag, {
        name: editForm.name.trim(),
        endpoint: editForm.endpoint.trim(),
        bucket: editForm.bucket.trim(),
        region: editForm.region.trim() || 'auto',
        prefix: editForm.prefix.trim() || null,
        forcePathStyle: editForm.forcePathStyle,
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

  const addButton = (
    <Button type="button" onClick={() => setCreateOpen(true)}>
      <Plus data-icon="inline-start" />
      {t('addStorage')}
    </Button>
  )

  const content = (
    <>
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
                <Button type="button" variant="destructive" onClick={() => void handleDeleteSelected()}>
                  <Trash2 data-icon="inline-start" />
                  {t('delete')}
                </Button>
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
                      <CardDescription className="truncate">
                        S3 · {item.bucket} ({item.region})
                      </CardDescription>
                    </div>
                  </div>
                  <CardAction className="flex items-center gap-2">
                    <Badge variant={item.isEnabled ? 'outline' : 'secondary'}>
                      {item.isEnabled ? t('enabled') : t('disabled')}
                    </Badge>
                    <StorageHealthBadge item={item} />
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-xs">
                  <span className="truncate">{item.endpoint}</span>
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
                </CardContent>
              </Card>
            ))}
          </div>
        </TooltipProvider>
      )}
    </>
  )

  if (framed) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('storages')}</CardTitle>
          <CardDescription>{t('storagesDescription')}</CardDescription>
          <CardAction>{addButton}</CardAction>
        </CardHeader>
        <CardContent>{content}</CardContent>
      </Card>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="font-semibold text-2xl tracking-tight">{t('storages')}</h1>
          <p className="text-muted-foreground text-sm">{t('storagesDescription')}</p>
        </div>
        {addButton}
      </div>
      {content}
    </div>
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

  return (
    <form className="flex flex-col gap-4 p-4" onSubmit={onSubmit}>
      <Field label={t('storageName')}>
        <Input
          value={form.name}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
          placeholder="My S3 Bucket"
          required
        />
      </Field>
      <Field label={t('endpoint')}>
        <Input
          type="url"
          value={form.endpoint}
          onChange={(event) => onChange({ ...form, endpoint: event.target.value })}
          placeholder="https://s3.us-east-1.amazonaws.com"
          required
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('storageBucket')}>
          <Input
            value={form.bucket}
            onChange={(event) => onChange({ ...form, bucket: event.target.value })}
            placeholder="zme-media"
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
      <Field label={t('storagePrefix')}>
        <Input
          value={form.prefix}
          onChange={(event) => onChange({ ...form, prefix: event.target.value })}
          placeholder="media/"
        />
      </Field>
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
      <div className="flex flex-wrap gap-6 pt-1">
        <div className="flex items-center gap-2 text-sm">
          <Switch
            id="storage-force-path-style"
            checked={form.forcePathStyle}
            onCheckedChange={(checked) => onChange({ ...form, forcePathStyle: checked })}
          />
          <label htmlFor="storage-force-path-style">{t('storageForcePathStyle')}</label>
        </div>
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

function fromSummary(item: StorageSummary): StorageFormState {
  return {
    name: item.name,
    endpoint: item.endpoint,
    bucket: item.bucket,
    region: item.region,
    prefix: item.prefix ?? '',
    accessKeyId: '',
    secretAccessKey: '',
    forcePathStyle: item.forcePathStyle,
    isDefault: item.isDefault,
    isEnabled: item.isEnabled,
  }
}
