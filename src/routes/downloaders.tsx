import type { DownloaderDetails, DownloaderInput, DownloaderSummary, DownloaderTokenCreated } from '@shared/types'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Activity, Cloud, Copy, Cpu, KeyRound, LoaderCircle, MapPin, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { FormEvent, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PageHeader, PageHeaderCount, ToolbarSpacer, ToolbarText } from '@/components/app-shell/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useDownloaders } from '@/hooks/use-downloader-queries'
import {
  checkDownloaderHealth,
  createDownloader,
  deleteDownloader,
  getDownloader,
  issueDownloaderToken,
  updateDownloader,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type DownloaderFormState = {
  description: string
  targetFolder: string
}

const initialForm: DownloaderFormState = { description: '', targetFolder: '' }

export function DownloadersPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const downloaders = useDownloaders()
  const items = downloaders.data ?? []
  const loading = downloaders.isLoading
  const [saving, setSaving] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [issuingTokenId, setIssuingTokenId] = useState<string | null>(null)
  const [issuedToken, setIssuedToken] = useState<DownloaderTokenCreated | null>(null)
  const [createForm, setCreateForm] = useState<DownloaderFormState>(initialForm)
  const [editForm, setEditForm] = useState<DownloaderFormState>(initialForm)

  useEffect(() => {
    if (downloaders.error) {
      toast.error(downloaders.error instanceof Error ? downloaders.error.message : t('downloadersLoadFailed'))
    }
  }, [downloaders.error, t])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      const created = await createDownloader(toDownloaderInput(createForm))
      const token = await issueDownloaderToken(created.id)
      setCreateForm(initialForm)
      await queryClient.invalidateQueries({ queryKey: queryKeys.downloaders })
      setCreateOpen(false)
      toast.success(t('downloaderCreated'))
      await openEdit(created, token)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderCreateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedId) return
    setSaving(true)
    try {
      const payload = await updateDownloader(selectedId, {
        description: editForm.description.trim() || null,
        options: { targetFolder: editForm.targetFolder.trim() || null },
      })
      queryClient.setQueryData<DownloaderSummary[]>(queryKeys.downloaders, (current = []) =>
        current.map((item) => (item.id === payload.id ? payload : item)),
      )
      setEditOpen(false)
      toast.success(t('downloaderUpdated'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderUpdateFailed'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteSelected() {
    if (!selectedId) return
    try {
      await deleteDownloader(selectedId)
      queryClient.setQueryData<DownloaderSummary[]>(queryKeys.downloaders, (current = []) =>
        current.filter((item) => item.id !== selectedId),
      )
      setEditOpen(false)
      setSelectedId(null)
      toast.success(t('downloaderDeleted'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderDeleteFailed'))
    }
  }

  async function handleHealthCheck(id: string) {
    setCheckingId(id)
    try {
      const payload = await checkDownloaderHealth(id)
      queryClient.setQueryData<DownloaderSummary[]>(queryKeys.downloaders, (current = []) =>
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
      toast.success(t('downloaderHealthChecked'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloaderHealthCheckFailed'))
    } finally {
      setCheckingId(null)
    }
  }

  async function handleIssueToken(id: string) {
    setIssuingTokenId(id)
    try {
      const created = await issueDownloaderToken(id)
      setIssuedToken(created)
      toast.success(t('agentTokenIssued'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('agentTokenIssueFailed'))
    } finally {
      setIssuingTokenId(null)
    }
  }

  async function openEdit(item: DownloaderSummary, token: DownloaderTokenCreated | null = null) {
    setSelectedId(item.id)
    setIssuedToken(token)
    setEditOpen(true)
    setEditing(true)
    setEditForm(fromSummary(item))
    try {
      const payload = await getDownloader(item.id)
      setEditForm(fromDetails(payload))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('downloadersLoadFailed'))
    } finally {
      setEditing(false)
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
            <DownloaderForm
              creating
              form={createForm}
              saving={saving}
              submitLabel={t('addDownloader')}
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
              <SheetTitle>{t('editDownloader')}</SheetTitle>
              <SheetDescription>{t('editDownloaderDescription')}</SheetDescription>
            </SheetHeader>
            {editing ? (
              <div className="flex flex-col gap-3 p-4">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-2/3" />
              </div>
            ) : (
              <>
                <DownloaderForm
                  form={editForm}
                  saving={saving}
                  submitLabel={t('save')}
                  onChange={setEditForm}
                  onSubmit={handleUpdate}
                />
                {selectedId ? (
                  <div className="flex flex-col gap-3 px-4 pb-4">
                    <Separator />
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-sm">{t('agentToken')}</div>
                        <div className="text-muted-foreground text-xs">{t('agentTokenDescription')}</div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={issuingTokenId === selectedId}
                        onClick={() => void handleIssueToken(selectedId)}
                      >
                        {issuingTokenId === selectedId ? (
                          <LoaderCircle data-icon="inline-start" className="animate-spin" />
                        ) : (
                          <KeyRound data-icon="inline-start" />
                        )}
                        {t('issueAgentToken')}
                      </Button>
                    </div>
                    {issuedToken && issuedToken.downloaderId === selectedId ? (
                      <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-xs">
                        <div className="font-medium text-foreground">{t('agentTokenOnceNotice')}</div>
                        <div className="flex items-center gap-2">
                          <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 font-mono">
                            {issuedToken.token}
                          </code>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              void navigator.clipboard?.writeText(issuedToken.token)
                              toast.success(t('copied'))
                            }}
                          >
                            <Copy className="size-3.5" />
                          </Button>
                        </div>
                        <div className="text-muted-foreground">
                          WSS: <code className="font-mono text-foreground">{issuedToken.sessionUrl}</code>
                        </div>
                      </div>
                    ) : null}
                    <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="font-medium text-foreground">{t('agentDockerRunTitle')}</div>
                          <div className="text-muted-foreground">{t('agentDockerRunDescription')}</div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const command = buildAgentDockerRunCommand(
                              issuedToken && issuedToken.downloaderId === selectedId
                                ? issuedToken.sessionUrl
                                : defaultAgentSessionUrl(selectedId),
                              issuedToken && issuedToken.downloaderId === selectedId
                                ? issuedToken.token
                                : '<AGENT_TOKEN>',
                            )
                            void navigator.clipboard?.writeText(command)
                            toast.success(t('copied'))
                          }}
                        >
                          <Copy data-icon="inline-start" className="size-3.5" />
                          {t('copyDockerCommand')}
                        </Button>
                      </div>
                      <pre className="overflow-x-auto rounded bg-background p-2.5 font-mono text-[11px] text-foreground leading-relaxed">
                        <code>
                          {buildAgentDockerRunCommand(
                            issuedToken && issuedToken.downloaderId === selectedId
                              ? issuedToken.sessionUrl
                              : defaultAgentSessionUrl(selectedId),
                            issuedToken && issuedToken.downloaderId === selectedId
                              ? issuedToken.token
                              : '<AGENT_TOKEN>',
                          )}
                        </code>
                      </pre>
                    </div>
                  </div>
                ) : null}
                <div className="px-4 pb-4">
                  <Separator className="mb-4" />
                  <Button type="button" variant="destructive" onClick={() => void handleDeleteSelected()}>
                    <Trash2 data-icon="inline-start" />
                    {t('deleteDownloader')}
                  </Button>
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>

        {loading ? <DownloadersSkeleton /> : null}
        {!loading && items.length === 0 ? <EmptyDownloaders /> : null}
        {!loading && items.length > 0 ? (
          <TooltipProvider>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {items.map((item) => (
                <DownloaderCard
                  key={item.id}
                  item={item}
                  checking={checkingId === item.id}
                  onEdit={openEdit}
                  onHealthCheck={handleHealthCheck}
                />
              ))}
            </div>
          </TooltipProvider>
        ) : null}
      </main>
    </>
  )
}

function DownloaderForm({
  creating = false,
  form,
  onChange,
  onSubmit,
  saving,
  submitLabel,
}: {
  creating?: boolean
  form: DownloaderFormState
  onChange: (form: DownloaderFormState) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  saving: boolean
  submitLabel: string
}) {
  const { t } = useTranslation()

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 p-4">
      {creating ? (
        <div className="rounded-lg border bg-muted/30 p-3 text-muted-foreground text-xs">
          {t('airkinoAgentEndpointHint')}
        </div>
      ) : null}

      <Field label={t('targetFolder')}>
        <Input
          value={form.targetFolder}
          onChange={(event) => onChange({ ...form, targetFolder: event.target.value })}
        />
      </Field>

      <Field label={t('downloaderDescription')}>
        <Input
          value={form.description}
          onChange={(event) => onChange({ ...form, description: event.target.value })}
          placeholder={t('downloaderDescriptionPlaceholder')}
        />
      </Field>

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

function DownloaderCard({
  checking,
  item,
  onEdit,
  onHealthCheck,
}: {
  checking: boolean
  item: DownloaderSummary
  onEdit: (item: DownloaderSummary) => Promise<void>
  onHealthCheck: (id: string) => Promise<void>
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
            <Cpu />
          </div>
          <div className="min-w-0">
            <CardTitle className="truncate">Airkino Agent</CardTitle>
            <CardDescription className="line-clamp-2">
              {item.description || t('downloaderNoDescription')}
            </CardDescription>
          </div>
        </div>
        <CardAction>
          <HealthBadge item={item} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/40 p-3 text-muted-foreground text-xs">
          <MapPin />
          <span className="min-w-0 truncate font-mono text-foreground">{`/api/downloaders/${item.id}/session`}</span>
        </div>
        <div className="grid gap-2 sm:flex sm:items-center sm:justify-between sm:gap-3">
          <StatusBadge enabled={item.enabled} />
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

function StatusBadge({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation()
  return <Badge variant={enabled ? 'outline' : 'secondary'}>{enabled ? t('enabled') : t('disabled')}</Badge>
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

function EmptyDownloaders() {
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
    </Empty>
  )
}

function toDownloaderInput(form: DownloaderFormState): DownloaderInput {
  const targetFolder = form.targetFolder.trim()
  return {
    description: form.description.trim() || undefined,
    kind: 'airkino_agent',
    endpoint: '',
    credentials: {},
    options: targetFolder ? { targetFolder } : {},
    enabled: true,
  }
}

function fromSummary(item: DownloaderSummary): DownloaderFormState {
  return { ...initialForm, description: item.description || '' }
}

function fromDetails(item: DownloaderDetails): DownloaderFormState {
  return { description: item.description || '', targetFolder: item.options.targetFolder || '' }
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
