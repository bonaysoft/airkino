import {
  DEFAULT_KNABEN_ENDPOINT,
  type IndexerDetails,
  type IndexerInput,
  type IndexerKind,
  type IndexerSummary,
} from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Database, LoaderCircle, MapPin, Plus, RefreshCw } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, ToolbarSpacer, ToolbarText } from '@/components/app-shell/page-header'
import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useIndexers } from '@/hooks/use-admin-queries'
import { checkIndexerHealth, createIndexer, deleteIndexer, getIndexer, updateIndexer } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type IndexerFormState = {
  kind: IndexerKind
  description: string
  endpoint: string
  apiKey: string
  enabled: boolean
  builtIn: boolean
}

const initialForm: IndexerFormState = {
  kind: 'prowlarr',
  description: '',
  endpoint: 'http://127.0.0.1:9696',
  apiKey: '',
  enabled: true,
  builtIn: false,
}

export function IndexersPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const indexers = useIndexers()
  const items = indexers.data ?? []
  const loading = indexers.isLoading
  const [saving, setSaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [createForm, setCreateForm] = useState<IndexerFormState>(initialForm)
  const [editForm, setEditForm] = useState<IndexerFormState>(initialForm)

  useEffect(() => {
    if (indexers.error) {
      toast.error(indexers.error instanceof Error ? indexers.error.message : t('indexersLoadFailed'))
    }
  }, [indexers.error, t])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      await createIndexer(toIndexerInput(createForm))
      setCreateForm(initialForm)
      await queryClient.invalidateQueries({ queryKey: queryKeys.indexers })
      setCreateOpen(false)
      toast.success(t('indexerCreated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexerCreateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId) return
    setSaving(true)
    try {
      const payload = await updateIndexer(selectedId, toIndexerInput(editForm))
      queryClient.setQueryData<IndexerSummary[]>(queryKeys.indexers, (current = []) =>
        current.map((item) => (item.id === payload.id ? payload : item)),
      )
      setEditOpen(false)
      toast.success(t('indexerUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexerUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleEnabled(item: IndexerSummary, enabled: boolean) {
    setTogglingId(item.id)
    try {
      const payload = await updateIndexer(item.id, { enabled })
      queryClient.setQueryData<IndexerSummary[]>(queryKeys.indexers, (current = []) =>
        current.map((entry) => (entry.id === payload.id ? payload : entry)),
      )
      toast.success(t('indexerUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexerUpdateFailed'))
    } finally {
      setTogglingId(null)
    }
  }

  async function handleDeleteSelected() {
    if (!selectedId) return
    try {
      await deleteIndexer(selectedId)
      queryClient.setQueryData<IndexerSummary[]>(queryKeys.indexers, (current = []) =>
        current.filter((item) => item.id !== selectedId),
      )
      setEditOpen(false)
      setSelectedId(null)
      toast.success(t('indexerDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexerDeleteFailed'))
    }
  }

  async function handleHealthCheck(id: string) {
    setCheckingId(id)
    try {
      const payload = await checkIndexerHealth(id)
      queryClient.setQueryData<IndexerSummary[]>(queryKeys.indexers, (current = []) =>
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
      toast.success(t('indexerHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexerHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  async function openEdit(item: IndexerSummary) {
    setSelectedId(item.id)
    setEditOpen(true)
    setEditing(true)
    setEditForm(fromSummary(item))
    try {
      const payload = await getIndexer(item.id)
      setEditForm(fromDetails(payload))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('indexersLoadFailed'))
    } finally {
      setEditing(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t('indexers')}
        meta={loading ? null : <PageHeaderCount>{items.length}</PageHeaderCount>}
        toolbar={
          <>
            <ToolbarText>{t('indexersDescription')}</ToolbarText>
            <ToolbarSpacer />
            <Button type="button" className="h-[34px] shrink-0 rounded-[10px]" onClick={() => setCreateOpen(true)}>
              <Plus data-icon="inline-start" />
              {t('addIndexer')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('addIndexer')}</SheetTitle>
              <SheetDescription>{t('addIndexerDescription')}</SheetDescription>
            </SheetHeader>
            <IndexerForm
              form={createForm}
              saving={saving}
              allowKindChange
              submitLabel={t('addIndexer')}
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
              <SheetTitle>{t('editIndexer')}</SheetTitle>
              <SheetDescription>{t('editIndexerDescription')}</SheetDescription>
            </SheetHeader>
            {editing ? (
              <div className="flex flex-col gap-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-2/3" />
              </div>
            ) : (
              <>
                <IndexerForm
                  form={editForm}
                  saving={saving}
                  allowKindChange={false}
                  submitLabel={t('save')}
                  onChange={setEditForm}
                  onSubmit={handleUpdate}
                />
                {!editForm.builtIn ? (
                  <div className="px-4 pb-4">
                    <Separator className="mb-4" />
                    <ConfirmDeleteButton
                      label={t('deleteIndexer')}
                      title={t('deleteConfirmTitle')}
                      description={t('deleteIndexerConfirmDescription')}
                      onConfirm={handleDeleteSelected}
                    />
                  </div>
                ) : null}
              </>
            )}
          </SheetContent>
        </Sheet>

        {loading ? <IndexersSkeleton /> : null}
        {!loading && items.length === 0 ? <EmptyIndexers /> : null}
        {!loading && items.length > 0 ? (
          <TooltipProvider>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {items.map((item) => (
                <IndexerCard
                  key={item.id}
                  item={item}
                  checking={checkingId === item.id}
                  toggling={togglingId === item.id}
                  onEdit={openEdit}
                  onHealthCheck={handleHealthCheck}
                  onToggleEnabled={handleToggleEnabled}
                />
              ))}
            </div>
          </TooltipProvider>
        ) : null}
      </main>
    </>
  )
}

function IndexerForm({
  form,
  onChange,
  onSubmit,
  saving,
  allowKindChange,
  submitLabel,
}: {
  form: IndexerFormState
  onChange: (form: IndexerFormState) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  saving: boolean
  allowKindChange: boolean
  submitLabel: string
}) {
  const { t } = useTranslation()
  const kindItems = [
    { label: 'Prowlarr', value: 'prowlarr' },
    { label: 'Knaben', value: 'knaben' },
  ]

  function handleKindChange(kind: string | null) {
    const nextKind: IndexerKind = kind === 'knaben' ? 'knaben' : 'prowlarr'
    const nextEndpoint =
      nextKind === 'knaben'
        ? DEFAULT_KNABEN_ENDPOINT
        : form.endpoint === DEFAULT_KNABEN_ENDPOINT
          ? 'http://127.0.0.1:9696'
          : form.endpoint
    onChange({ ...form, kind: nextKind, endpoint: nextEndpoint })
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 p-4">
      <Field label={t('indexerKind')}>
        {allowKindChange ? (
          <Select items={kindItems} value={form.kind} onValueChange={handleKindChange}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="prowlarr">Prowlarr</SelectItem>
                <SelectItem value="knaben">Knaben</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        ) : (
          <Input value={formatIndexerKind(form.kind)} disabled />
        )}
      </Field>

      <Field label={t('indexerEndpoint')}>
        <Input
          value={form.endpoint}
          onChange={(event) => onChange({ ...form, endpoint: event.target.value })}
          placeholder={form.kind === 'knaben' ? DEFAULT_KNABEN_ENDPOINT : 'http://127.0.0.1:9696'}
          required
        />
      </Field>

      {form.kind === 'prowlarr' ? (
        <Field label={t('apiKey')}>
          <Input
            type="password"
            value={form.apiKey}
            onChange={(event) => onChange({ ...form, apiKey: event.target.value })}
            required
          />
        </Field>
      ) : null}

      <Field label={t('indexerDescription')}>
        <Input
          value={form.description}
          onChange={(event) => onChange({ ...form, description: event.target.value })}
          placeholder={t('indexerDescriptionPlaceholder')}
        />
      </Field>

      <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
        <span className="font-medium text-sm">{t('indexerEnabled')}</span>
        <Switch checked={form.enabled} onCheckedChange={(enabled) => onChange({ ...form, enabled })} />
      </div>

      <Button type="submit" disabled={saving}>
        {saving ? (
          <LoaderCircle data-icon="inline-start" className="animate-spin" />
        ) : (
          <Plus data-icon="inline-start" />
        )}
        {submitLabel}
      </Button>
    </form>
  )
}

function IndexerCard({
  checking,
  toggling,
  item,
  onEdit,
  onHealthCheck,
  onToggleEnabled,
}: {
  checking: boolean
  toggling: boolean
  item: IndexerSummary
  onEdit: (item: IndexerSummary) => Promise<void>
  onHealthCheck: (id: string) => Promise<void>
  onToggleEnabled: (item: IndexerSummary, enabled: boolean) => Promise<void>
}) {
  const { t } = useTranslation()

  return (
    <Card
      className="w-full cursor-pointer transition-colors hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={() => void onEdit(item)}
    >
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Database />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <CardTitle className="truncate">{formatIndexerKind(item.kind)}</CardTitle>
              {item.builtIn ? <Badge variant="secondary">{t('builtIn')}</Badge> : null}
            </div>
            <CardDescription className="line-clamp-2">{item.description || t('indexerNoDescription')}</CardDescription>
          </div>
        </div>
        <CardAction>
          <HealthBadge item={item} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/40 p-3 text-muted-foreground text-xs">
          <MapPin />
          <span className="min-w-0 truncate font-mono text-foreground">{item.endpoint}</span>
        </div>
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between sm:gap-3">
          <div className="flex items-center gap-2">
            <Switch
              aria-label={`${t('indexerEnabled')} ${formatIndexerKind(item.kind)}`}
              checked={item.enabled}
              disabled={toggling}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              onCheckedChange={(enabled) => void onToggleEnabled(item, enabled)}
            />
            <StatusBadge enabled={item.enabled} />
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={(event) => {
                    event.stopPropagation()
                    void onHealthCheck(item.id)
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                  disabled={checking}
                />
              }
            >
              {checking ? (
                <LoaderCircle data-icon="inline-start" className="animate-spin" />
              ) : (
                <RefreshCw data-icon="inline-start" />
              )}
              {t('checkConnection')}
            </TooltipTrigger>
            <TooltipContent>{getHealthDetails(item, t)}</TooltipContent>
          </Tooltip>
        </div>
      </CardContent>
    </Card>
  )
}

function formatIndexerKind(kind: IndexerKind): string {
  return kind === 'knaben' ? 'Knaben' : 'Prowlarr'
}

function StatusBadge({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation()
  return <Badge variant={enabled ? 'outline' : 'secondary'}>{enabled ? t('enabled') : t('disabled')}</Badge>
}

function HealthBadge({ item }: { item: IndexerSummary }) {
  const { t } = useTranslation()
  const label =
    item.healthStatus === 'online'
      ? t('healthOnline')
      : item.healthStatus === 'offline'
        ? t('healthOffline')
        : t('healthUnknown')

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
      <TooltipContent>{getHealthDetails(item, t)}</TooltipContent>
    </Tooltip>
  )
}

function Field({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <div className={className}>
      <span className="mb-1.5 block font-medium text-muted-foreground text-xs uppercase tracking-[0.08em]">
        {label}
      </span>
      {children}
    </div>
  )
}

function IndexersSkeleton() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-10 w-full" />
      </CardContent>
    </Card>
  )
}

function EmptyIndexers() {
  const { t } = useTranslation()

  return (
    <Empty className="min-h-[360px] w-full border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Database />
        </EmptyMedia>
        <EmptyTitle>{t('noIndexers')}</EmptyTitle>
        <EmptyDescription>{t('noIndexersDescription')}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function toIndexerInput(form: IndexerFormState): IndexerInput {
  return {
    description: form.description.trim() || undefined,
    kind: form.kind,
    endpoint: form.endpoint.trim(),
    credentials: form.kind === 'prowlarr' ? { apiKey: form.apiKey } : {},
    options: {},
    enabled: form.enabled,
  }
}

function fromSummary(item: IndexerSummary): IndexerFormState {
  return {
    ...initialForm,
    kind: item.kind,
    description: item.description || '',
    endpoint: item.endpoint,
    enabled: item.enabled,
    builtIn: item.builtIn,
  }
}

function fromDetails(item: IndexerDetails): IndexerFormState {
  return {
    kind: item.kind,
    description: item.description || '',
    endpoint: item.endpoint,
    apiKey: item.credentials.apiKey || '',
    enabled: item.enabled,
    builtIn: item.builtIn,
  }
}

function getHealthDetails(item: IndexerSummary, t: (key: string, options?: Record<string, string>) => string) {
  const checkedAt = item.healthCheckedAt ? dayjs(item.healthCheckedAt).fromNow() : t('neverChecked')
  const message = item.healthMessage || t('noHealthMessage')
  return t('healthDetails', { checkedAt, message })
}
