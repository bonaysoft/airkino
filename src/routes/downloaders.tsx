import type { DownloaderSummary, DownloaderTokenCreated } from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Cloud, Copy, Cpu, KeyRound, LoaderCircle, Plus, RefreshCw } from 'lucide-react'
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
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useDownloaders } from '@/hooks/use-downloader-queries'
import {
  checkDownloaderHealth,
  createDownloader,
  deleteDownloader,
  issueDownloaderToken,
  updateDownloader,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type DownloaderFormState = {
  name: string
  enabled: boolean
}

const initialForm: DownloaderFormState = { name: '', enabled: true }

export function DownloadersPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const downloaders = useDownloaders()
  const items = downloaders.data ?? []
  const loading = downloaders.isLoading
  const [saving, setSaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [selected, setSelected] = useState<DownloaderSummary | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [issuingToken, setIssuingToken] = useState(false)
  const [issuedToken, setIssuedToken] = useState<DownloaderTokenCreated | null>(null)
  const [createForm, setCreateForm] = useState<DownloaderFormState>(initialForm)
  const [editForm, setEditForm] = useState<DownloaderFormState>(initialForm)

  useEffect(() => {
    if (downloaders.error) {
      toast.error(downloaders.error instanceof Error ? downloaders.error.message : t('downloadersLoadFailed'))
    }
  }, [downloaders.error, t])

  function replaceItem(next: DownloaderSummary) {
    queryClient.setQueryData<DownloaderSummary[]>(queryKeys.downloaders, (current = []) =>
      current.map((item) => (item.id === next.id ? next : item)),
    )
  }

  function openEdit(item: DownloaderSummary, token: DownloaderTokenCreated | null = null) {
    setSelected(item)
    setIssuedToken(token)
    setEditForm({ name: item.description ?? '', enabled: item.enabled })
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      const created = await createDownloader({
        description: createForm.name.trim() || undefined,
        kind: 'airkino_agent',
        endpoint: '',
        credentials: {},
        options: {},
        enabled: true,
      })
      const token = await issueDownloaderToken(created.id)
      setCreateForm(initialForm)
      await queryClient.invalidateQueries({ queryKey: queryKeys.downloaders })
      setCreateOpen(false)
      toast.success(t('downloaderCreated'))
      openEdit(created, token)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderCreateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    setSaving(true)
    try {
      const payload = await updateDownloader(selected.id, {
        description: editForm.name.trim() || null,
        enabled: editForm.enabled,
      })
      replaceItem(payload)
      setSelected(null)
      toast.success(t('downloaderUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteDownloader(id)
      queryClient.setQueryData<DownloaderSummary[]>(queryKeys.downloaders, (current = []) =>
        current.filter((item) => item.id !== id),
      )
      setSelected(null)
      toast.success(t('downloaderDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderDeleteFailed'))
    }
  }

  async function handleHealthCheck(item: DownloaderSummary) {
    setCheckingId(item.id)
    try {
      const payload = await checkDownloaderHealth(item.id)
      replaceItem({
        ...item,
        healthStatus: payload.status,
        healthMessage: payload.message,
        healthCheckedAt: payload.checkedAt,
      })
      toast.success(t('downloaderHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  async function handleIssueToken(id: string) {
    setIssuingToken(true)
    try {
      setIssuedToken(await issueDownloaderToken(id))
      toast.success(t('agentTokenIssued'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('agentTokenIssueFailed'))
    } finally {
      setIssuingToken(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t('downloaders')}
        meta={loading ? null : <PageHeaderCount>{items.length}</PageHeaderCount>}
        toolbar={
          <>
            <ToolbarText>{t('downloadersDescription')}</ToolbarText>
            <ToolbarSpacer />
            <Button type="button" className="h-[34px] shrink-0 rounded-[10px]" onClick={() => setCreateOpen(true)}>
              <Plus data-icon="inline-start" />
              {t('addDownloader')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('addDownloader')}</SheetTitle>
              <SheetDescription>{t('addDownloaderDescription')}</SheetDescription>
            </SheetHeader>
            <form onSubmit={handleCreate} className="flex flex-col gap-4 p-4">
              <div className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs">
                {t('airkinoAgentEndpointHint')}
              </div>
              <Field label={t('downloaderName')}>
                <Input
                  value={createForm.name}
                  onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
                  placeholder={t('downloaderNamePlaceholder')}
                />
              </Field>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <LoaderCircle data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Plus data-icon="inline-start" />
                )}
                {t('addDownloader')}
              </Button>
            </form>
          </SheetContent>
        </Sheet>

        <Sheet open={selected !== null} onOpenChange={(open) => (open ? null : setSelected(null))}>
          <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
            <SheetHeader>
              <SheetTitle>{t('editDownloader')}</SheetTitle>
              <SheetDescription>{t('editDownloaderDescription')}</SheetDescription>
            </SheetHeader>
            {selected ? (
              <div className="flex flex-col gap-5 p-4">
                <form onSubmit={handleUpdate} className="flex flex-col gap-4">
                  <Field label={t('downloaderName')}>
                    <Input
                      value={editForm.name}
                      onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                      placeholder={t('downloaderNamePlaceholder')}
                    />
                  </Field>
                  <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div>
                      <label htmlFor="downloader-enabled" className="font-medium text-sm">
                        {t('enabled')}
                      </label>
                      <div className="text-muted-foreground text-xs">{t('downloaderEnabledHint')}</div>
                    </div>
                    <Switch
                      id="downloader-enabled"
                      checked={editForm.enabled}
                      onCheckedChange={(checked) => setEditForm({ ...editForm, enabled: checked })}
                    />
                  </div>
                  <Button type="submit" disabled={saving} className="self-end">
                    {saving ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
                    {t('save')}
                  </Button>
                </form>
                <Separator />
                <AgentConnection
                  downloaderId={selected.id}
                  issuedToken={issuedToken?.downloaderId === selected.id ? issuedToken : null}
                  issuing={issuingToken}
                  onIssue={() => void handleIssueToken(selected.id)}
                />
                <Separator />
                <div className="flex flex-col gap-2">
                  <div className="font-medium text-sm">{t('dangerZone')}</div>
                  <div className="text-muted-foreground text-xs">{t('deleteDownloaderHint')}</div>
                  <div>
                    <ConfirmDeleteButton
                      label={t('deleteDownloader')}
                      title={t('deleteDownloaderConfirmTitle')}
                      description={t('deleteDownloaderConfirmDescription', {
                        name: selected.description || 'Airkino Agent',
                      })}
                      onConfirm={() => handleDelete(selected.id)}
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {loading ? <DownloadersSkeleton /> : null}
        {!loading && items.length === 0 ? <EmptyDownloaders onAdd={() => setCreateOpen(true)} /> : null}
        {!loading && items.length > 0 ? (
          <TooltipProvider>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {items.map((item) => (
                <DownloaderCard
                  key={item.id}
                  item={item}
                  checking={checkingId === item.id}
                  onEdit={() => openEdit(item)}
                  onHealthCheck={() => void handleHealthCheck(item)}
                />
              ))}
            </div>
          </TooltipProvider>
        ) : null}
      </main>
    </>
  )
}

function AgentConnection({
  downloaderId,
  issuedToken,
  issuing,
  onIssue,
}: {
  downloaderId: string
  issuedToken: DownloaderTokenCreated | null
  issuing: boolean
  onIssue: () => void
}) {
  const { t } = useTranslation()
  const command = buildAgentDockerRunCommand(
    issuedToken?.sessionUrl ?? defaultAgentSessionUrl(downloaderId),
    issuedToken?.token ?? '<AGENT_TOKEN>',
  )

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium text-sm">{t('agentToken')}</div>
          <div className="text-muted-foreground text-xs">{t('agentTokenDescription')}</div>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={issuing} onClick={onIssue}>
          {issuing ? (
            <LoaderCircle data-icon="inline-start" className="animate-spin" />
          ) : (
            <KeyRound data-icon="inline-start" />
          )}
          {t('issueAgentToken')}
        </Button>
      </div>
      {issuedToken ? (
        <div className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
          <div className="font-medium text-foreground">{t('agentTokenOnceNotice')}</div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 font-mono">
              {issuedToken.token}
            </code>
            <CopyButton value={issuedToken.token} label={t('copy')} />
          </div>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="font-medium text-foreground">{t('agentDockerRunTitle')}</div>
            <div className="text-muted-foreground">{t('agentDockerRunDescription')}</div>
          </div>
          <CopyButton value={command} label={t('copyDockerCommand')} withLabel />
        </div>
        <pre className="overflow-x-auto rounded bg-background p-2.5 font-mono text-[11px] text-foreground leading-relaxed">
          <code>{command}</code>
        </pre>
      </div>
    </div>
  )
}

function CopyButton({ value, label, withLabel = false }: { value: string; label: string; withLabel?: boolean }) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      size="sm"
      variant={withLabel ? 'outline' : 'ghost'}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value)
        toast.success(t('copied'))
      }}
    >
      <Copy data-icon={withLabel ? 'inline-start' : undefined} className="size-3.5" />
      {withLabel ? label : null}
    </Button>
  )
}

function DownloaderCard({
  checking,
  item,
  onEdit,
  onHealthCheck,
}: {
  checking: boolean
  item: DownloaderSummary
  onEdit: () => void
  onHealthCheck: () => void
}) {
  const { t } = useTranslation()

  return (
    <Card
      className="w-full cursor-pointer transition-colors hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      onClick={onEdit}
    >
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Cpu />
          </div>
          <div className="min-w-0">
            <CardTitle className="truncate">{item.description || 'Airkino Agent'}</CardTitle>
            <CardDescription className="truncate">
              {t('downloaderAddedAt', { time: dayjs(item.createdAt).fromNow() })}
            </CardDescription>
          </div>
        </div>
        <CardAction className="flex items-center gap-2">
          {item.enabled ? null : <Badge variant="secondary">{t('disabled')}</Badge>}
          <HealthBadge item={item} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-muted-foreground text-xs">{getHealthDetails(item, t)}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={(event) => {
            event.stopPropagation()
            onHealthCheck()
          }}
          onKeyDown={(event) => event.stopPropagation()}
          disabled={checking}
        >
          {checking ? (
            <LoaderCircle data-icon="inline-start" className="animate-spin" />
          ) : (
            <RefreshCw data-icon="inline-start" />
          )}
          {t('checkConnection')}
        </Button>
      </CardContent>
    </Card>
  )
}

function HealthBadge({ item }: { item: DownloaderSummary }) {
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
            className={cn(
              item.healthStatus === 'online' && 'text-emerald-600 dark:text-emerald-400',
              item.healthStatus === 'offline' && 'text-destructive',
            )}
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

function DownloadersSkeleton() {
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

function EmptyDownloaders({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation()

  return (
    <Empty className="min-h-[360px] w-full border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Cloud />
        </EmptyMedia>
        <EmptyTitle>{t('noDownloaders')}</EmptyTitle>
        <EmptyDescription>{t('noDownloadersDescription')}</EmptyDescription>
      </EmptyHeader>
      <Button type="button" variant="outline" onClick={onAdd}>
        <Plus data-icon="inline-start" />
        {t('addDownloader')}
      </Button>
    </Empty>
  )
}

function getHealthDetails(item: DownloaderSummary, t: (key: string, options?: Record<string, string>) => string) {
  const checkedAt = item.healthCheckedAt ? dayjs(item.healthCheckedAt).fromNow() : t('neverChecked')
  const message = item.healthMessage || t('noHealthMessage')
  return t('healthDetails', { checkedAt, message })
}

const AGENT_DOCKER_IMAGE = 'ghcr.io/bonaysoft/airkino-agent:latest'

function defaultAgentSessionUrl(downloaderId: string): string {
  if (typeof window === 'undefined' || !window.location?.host) {
    return `wss://<your-airkino-host>/api/downloaders/${downloaderId}/session`
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/api/downloaders/${downloaderId}/session`
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function buildAgentDockerRunCommand(sessionUrl: string, token: string): string {
  return [
    'docker run -d \\',
    '  --name airkino-downloader \\',
    '  --restart unless-stopped \\',
    `  -e UPSTREAM_URL=${shellQuote(sessionUrl)} \\`,
    `  -e AGENT_TOKEN=${shellQuote(token)} \\`,
    '  -v airkino-downloader-data:/data/downloads \\',
    `  ${AGENT_DOCKER_IMAGE}`,
  ].join('\n')
}
