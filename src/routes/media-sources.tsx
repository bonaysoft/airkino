import type {
  AppRuntimeConfig,
  MediaSourceDetails,
  MediaSourceInput,
  MediaSourceMode,
  MediaSourceSummary,
} from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Cloud, Database, KeyRound, LoaderCircle, Plus, RefreshCw } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, ToolbarSpacer, ToolbarText } from '@/components/app-shell/page-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useAppRuntimeConfig, useMediaSources } from '@/hooks/use-admin-queries'
import {
  checkMediaSourceHealth,
  createMediaSource,
  deleteMediaSource,
  getMediaSource,
  updateMediaSource,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type MediaSourceFormState = {
  description: string
  mode: MediaSourceMode
  apiKey: string
  language: string
  enabled: boolean
}

const initialForm: MediaSourceFormState = {
  description: 'TMDB',
  mode: 'managed',
  apiKey: '',
  language: 'zh-CN',
  enabled: true,
}

export function MediaSourcesPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const mediaSources = useMediaSources()
  const runtimeConfig = useAppRuntimeConfig()
  const items = mediaSources.data ?? []
  const loading = mediaSources.isLoading
  const managedAvailable = runtimeConfig.data?.tmdb.managedAvailable ?? false
  const [saving, setSaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [createForm, setCreateForm] = useState<MediaSourceFormState>(initialForm)
  const [editForm, setEditForm] = useState<MediaSourceFormState>(initialForm)

  useEffect(() => {
    if (mediaSources.error) {
      toast.error(mediaSources.error instanceof Error ? mediaSources.error.message : t('mediaSourcesLoadFailed'))
    }
  }, [mediaSources.error, t])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await createMediaSource(toMediaSourceInput(createForm))
      setCreateForm(initialForm)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.mediaSources }),
        queryClient.invalidateQueries({ queryKey: queryKeys.appConfig }),
      ])
      setCreateOpen(false)
      toast.success(t('mediaSourceCreated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaSourceCreateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId) return
    setSaving(true)
    try {
      const payload = await updateMediaSource(selectedId, toMediaSourceInput(editForm))
      queryClient.setQueryData<MediaSourceSummary[]>(queryKeys.mediaSources, (current = []) =>
        current.map((item) => (item.id === payload.id ? payload : item)),
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.appConfig })
      setEditOpen(false)
      toast.success(t('mediaSourceUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaSourceUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteSelected() {
    if (!selectedId) return
    try {
      await deleteMediaSource(selectedId)
      queryClient.setQueryData<MediaSourceSummary[]>(queryKeys.mediaSources, (current = []) =>
        current.filter((item) => item.id !== selectedId),
      )
      await queryClient.invalidateQueries({ queryKey: queryKeys.appConfig })
      setEditOpen(false)
      setSelectedId(null)
      toast.success(t('mediaSourceDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaSourceDeleteFailed'))
    }
  }

  async function handleHealthCheck(id: string) {
    setCheckingId(id)
    try {
      const payload = await checkMediaSourceHealth(id)
      queryClient.setQueryData<MediaSourceSummary[]>(queryKeys.mediaSources, (current = []) =>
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
      toast.success(t('mediaSourceHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaSourceHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  async function openEdit(item: MediaSourceSummary) {
    setSelectedId(item.id)
    setEditOpen(true)
    setEditing(true)
    setEditForm(fromSummary(item))
    try {
      const payload = await getMediaSource(item.id)
      setEditForm(fromDetails(payload))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaSourcesLoadFailed'))
    } finally {
      setEditing(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t('mediaSources')}
        meta={loading ? null : <PageHeaderCount>{items.length}</PageHeaderCount>}
        toolbar={
          <>
            <ToolbarText>{t('mediaSourcesDescription')}</ToolbarText>
            <ToolbarSpacer />
            <Button type="button" className="h-[34px] shrink-0 rounded-[10px]" onClick={() => setCreateOpen(true)}>
              <Plus data-icon="inline-start" />
              {t('addMediaSource')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        {runtimeConfig.data ? <TmdbRuntimeStatusCard config={runtimeConfig.data} /> : null}

        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('addMediaSource')}</SheetTitle>
              <SheetDescription>{t('addMediaSourceDescription')}</SheetDescription>
            </SheetHeader>
            <MediaSourceForm
              form={createForm}
              managedAvailable={managedAvailable}
              saving={saving}
              submitLabel={t('addMediaSource')}
              onChange={setCreateForm}
              onSubmit={handleCreate}
            />
          </SheetContent>
        </Sheet>

        <Sheet
          open={editOpen}
          onOpenChange={(open) => {
            setEditOpen(open)
            if (!open) setSelectedId(null)
          }}
        >
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('editMediaSource')}</SheetTitle>
              <SheetDescription>{t('editMediaSourceDescription')}</SheetDescription>
            </SheetHeader>
            {editing ? (
              <div className="flex flex-col gap-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-2/3" />
              </div>
            ) : (
              <>
                <MediaSourceForm
                  form={editForm}
                  managedAvailable={managedAvailable}
                  saving={saving}
                  submitLabel={t('save')}
                  onChange={setEditForm}
                  onSubmit={handleUpdate}
                />
                <div className="px-4 pb-4">
                  <Separator className="mb-4" />
                  <ConfirmDeleteButton
                    label={t('deleteMediaSource')}
                    title={t('deleteConfirmTitle')}
                    description={t('deleteMediaSourceConfirmDescription')}
                    onConfirm={handleDeleteSelected}
                  />
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>

        {loading ? <MediaSourcesSkeleton /> : null}
        {!loading && items.length === 0 ? <EmptyMediaSources /> : null}
        {!loading && items.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {items.map((item) => (
              <MediaSourceCard
                key={item.id}
                item={item}
                checking={checkingId === item.id}
                onEdit={openEdit}
                onHealthCheck={handleHealthCheck}
              />
            ))}
          </div>
        ) : null}
      </main>
    </>
  )
}

function TmdbRuntimeStatusCard({ config }: { config: AppRuntimeConfig }) {
  const { t } = useTranslation()
  const isManaged = config.tmdb.mode === 'managed'

  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {isManaged ? <Cloud className="size-4" /> : <KeyRound className="size-4" />}
          {t('tmdbRuntimeTitle')}
        </CardTitle>
        <CardDescription>{isManaged ? t('tmdbModeManaged') : t('tmdbModeCustom')}</CardDescription>
        <CardAction>
          <Badge variant={config.tmdb.configured ? 'outline' : 'secondary'}>
            {config.tmdb.configured ? t('tmdbStatusReady') : t('tmdbStatusUnavailable')}
          </Badge>
        </CardAction>
      </CardHeader>
      {isManaged && !config.tmdb.managedAvailable ? (
        <CardContent>
          <Alert>
            <AlertDescription>{t('tmdbManagedUnavailable')}</AlertDescription>
          </Alert>
        </CardContent>
      ) : null}
    </Card>
  )
}

function MediaSourceForm({
  form,
  managedAvailable,
  onChange,
  onSubmit,
  saving,
  submitLabel,
}: {
  form: MediaSourceFormState
  managedAvailable: boolean
  onChange: (form: MediaSourceFormState) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  saving: boolean
  submitLabel: string
}) {
  const { t } = useTranslation()
  const modeItems = [
    { label: t('tmdbModeManaged'), value: 'managed' },
    { label: t('tmdbModeCustom'), value: 'custom' },
  ]
  const languageItems = [
    { label: '中文', value: 'zh-CN' },
    { label: 'English', value: 'en-US' },
  ]

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 p-4">
      <Field label={t('mediaSourceKind')}>
        <Input value="TMDB" disabled />
      </Field>
      <Field label={t('mediaSourceMode')}>
        <Select
          items={modeItems}
          value={form.mode}
          onValueChange={(mode) => onChange({ ...form, mode: mode === 'custom' ? 'custom' : 'managed' })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="managed">{t('tmdbModeManaged')}</SelectItem>
              <SelectItem value="custom">{t('tmdbModeCustom')}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      {form.mode === 'managed' ? (
        <Alert>
          <AlertDescription>{managedAvailable ? t('tmdbManagedReady') : t('tmdbManagedUnavailable')}</AlertDescription>
        </Alert>
      ) : (
        <Field label={t('apiKey')}>
          <Input
            type="password"
            value={form.apiKey}
            onChange={(event) => onChange({ ...form, apiKey: event.target.value })}
            required
          />
        </Field>
      )}
      <Field label={t('mediaSourceDescription')}>
        <Input value={form.description} onChange={(event) => onChange({ ...form, description: event.target.value })} />
      </Field>
      <Field label={t('defaultLanguage')}>
        <Select
          items={languageItems}
          value={form.language}
          onValueChange={(language) => onChange({ ...form, language: language || 'zh-CN' })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="zh-CN">中文</SelectItem>
              <SelectItem value="en-US">English</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
        <span className="font-medium text-sm">{t('mediaSourceEnabled')}</span>
        <Switch checked={form.enabled} onCheckedChange={(enabled) => onChange({ ...form, enabled })} />
      </div>
      <Button type="submit" disabled={saving}>
        {saving ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
        {submitLabel}
      </Button>
    </form>
  )
}

function MediaSourceCard({
  item,
  checking,
  onEdit,
  onHealthCheck,
}: {
  item: MediaSourceSummary
  checking: boolean
  onEdit: (item: MediaSourceSummary) => void
  onHealthCheck: (id: string) => void
}) {
  const { t } = useTranslation()
  const status = getStatusCopy(item.healthStatus, t)

  return (
    <Card className="w-full overflow-hidden rounded-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-5" />
          TMDB
          <Badge variant="outline">{item.mode === 'managed' ? t('tmdbModeManaged') : t('tmdbModeCustom')}</Badge>
        </CardTitle>
        <CardDescription>{item.description || t('mediaSourceNoDescription')}</CardDescription>
        <CardAction>
          <Badge variant={item.enabled ? 'default' : 'secondary'}>{item.enabled ? t('enabled') : t('disabled')}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <Activity className={cn('size-4', status.className)} />
          <span className={status.className}>{status.label}</span>
          <span className="ml-auto min-w-0 text-muted-foreground">
            {item.healthCheckedAt ? dayjs(item.healthCheckedAt).fromNow() : t('neverChecked')}
          </span>
        </div>
        <div className="grid gap-2 sm:flex sm:flex-wrap">
          <Button type="button" variant="outline" onClick={() => onEdit(item)}>
            {t('edit')}
          </Button>
          <Button type="button" variant="secondary" disabled={checking} onClick={() => onHealthCheck(item.id)}>
            {checking ? (
              <LoaderCircle data-icon="inline-start" className="animate-spin" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {t('checkConnection')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function EmptyMediaSources() {
  const { t } = useTranslation()
  return (
    <Empty>
      <EmptyMedia>
        <Database />
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>{t('noMediaSources')}</EmptyTitle>
        <EmptyDescription>{t('noMediaSourcesDescription')}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function MediaSourcesSkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {['media-source-skeleton-1', 'media-source-skeleton-2'].map((key) => (
        <Skeleton key={key} className="h-56 w-full rounded-lg" />
      ))}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-2 text-sm">
      <span>{label}</span>
      {children}
    </div>
  )
}

function toMediaSourceInput(form: MediaSourceFormState): MediaSourceInput {
  return {
    description: form.description,
    kind: 'tmdb',
    mode: form.mode,
    credentials: form.mode === 'custom' ? { apiKey: form.apiKey } : {},
    options: {
      mode: form.mode,
      language: form.language,
    },
    enabled: form.enabled,
  }
}

function fromSummary(item: MediaSourceSummary): MediaSourceFormState {
  return {
    description: item.description || '',
    mode: item.mode,
    apiKey: '',
    language: 'zh-CN',
    enabled: item.enabled,
  }
}

function fromDetails(item: MediaSourceDetails): MediaSourceFormState {
  return {
    description: item.description || '',
    mode: item.mode,
    apiKey: item.credentials.apiKey || '',
    language: item.options.language || 'zh-CN',
    enabled: item.enabled,
  }
}

function getStatusCopy(status: MediaSourceSummary['healthStatus'], t: (key: string) => string) {
  if (status === 'online') return { label: t('healthOnline'), className: 'text-emerald-600' }
  if (status === 'offline') return { label: t('healthOffline'), className: 'text-destructive' }
  return { label: t('healthUnknown'), className: 'text-muted-foreground' }
}
