import type { ConnectorSummary, CreatedAppPassword } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Copy,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/contexts/auth'
import { musicConnectorUiModules } from '@/features/music-connectors/registry'
import {
  createAppPassword,
  deleteAppPassword,
  deleteConnector,
  getStremioAddon,
  listAppPasswords,
  listConnectors,
  resetStremioAddonToken,
  saveDoubanConnector,
  syncConnector,
  updateConnector,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function SettingsPage() {
  return (
    <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
      <ProfileSettings />
      <JellyfinSettings />
      <StremioSettings />
      <ConnectorSettings />
    </main>
  )
}

function ProfileSettings() {
  const { user } = useAuth()
  const { t } = useTranslation()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile')}</CardTitle>
        <CardDescription>Identity details are managed by the configured OIDC provider.</CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between gap-4">
        <div>
          <div className="font-medium text-sm">{user.name}</div>
          <div className="mt-1 text-muted-foreground text-sm">{user.email ?? user.subject}</div>
          <div className="mt-1 text-muted-foreground text-xs">{user.issuer}</div>
        </div>
      </CardContent>
    </Card>
  )
}

function JellyfinSettings() {
  const { user } = useAuth()
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [created, setCreated] = useState<CreatedAppPassword | null>(null)
  const serverAddress = `${window.location.origin}/jellyfin`
  const appPasswords = useQuery({ queryKey: queryKeys.appPasswords, queryFn: listAppPasswords })
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.appPasswords })

  const create = useMutation({
    mutationFn: () => createAppPassword(name.trim()),
    onSuccess: async (result) => {
      setCreated(result)
      setName('')
      await refresh()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('appPasswordCreateFailed')),
  })

  const revoke = useMutation({
    mutationFn: deleteAppPassword,
    onSuccess: async () => {
      await refresh()
      toast.success(t('appPasswordRevoked'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('appPasswordRevokeFailed')),
  })

  async function copy(value: string) {
    await navigator.clipboard.writeText(value)
    toast.success(t('copied'))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('jellyfin')}</CardTitle>
        <CardDescription>{t('jellyfinDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-2 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-2">
          <div className="min-w-0">
            <div className="text-muted-foreground text-xs">{t('jellyfinServerAddress')}</div>
            <div className="flex items-center gap-1">
              <span className="truncate font-mono">{serverAddress}</span>
              <Button variant="ghost" size="icon-sm" aria-label={t('copy')} onClick={() => void copy(serverAddress)}>
                <Copy />
              </Button>
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-muted-foreground text-xs">{t('jellyfinUsername')}</div>
            <div className="truncate py-1 font-mono">{user.name}</div>
          </div>
        </div>
        {created ? (
          <div className="grid gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
            <div className="font-medium">{t('appPasswordCreated', { name: created.name })}</div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-background px-2 py-1 font-mono text-base">{created.password}</code>
              <Button variant="outline" size="sm" onClick={() => void copy(created.password)}>
                <Copy />
                {t('copy')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
                {t('done')}
              </Button>
            </div>
            <div className="text-muted-foreground text-xs">{t('appPasswordShownOnce')}</div>
          </div>
        ) : null}
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault()
            create.mutate()
          }}
        >
          <Input
            aria-label={t('appPasswordName')}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('appPasswordNamePlaceholder')}
            maxLength={100}
          />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {create.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />}
            {t('generateAppPassword')}
          </Button>
        </form>
        {appPasswords.data?.length ? (
          <ul className="grid gap-2">
            {appPasswords.data.map((item) => (
              <li key={item.id} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{item.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {t('appPasswordCreatedAt', { date: new Date(item.createdAt).toLocaleString() })} ·{' '}
                    {item.lastUsedAt
                      ? t('appPasswordLastUsed', { date: new Date(item.lastUsedAt).toLocaleString() })
                      : t('appPasswordNeverUsed')}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => revoke.mutate(item.id)}
                  disabled={revoke.isPending && revoke.variables === item.id}
                >
                  <Trash2 />
                  {t('revoke')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-muted-foreground text-sm">{t('noAppPasswords')}</div>
        )}
      </CardContent>
    </Card>
  )
}

function StremioSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const addon = useQuery({ queryKey: queryKeys.stremioAddon, queryFn: getStremioAddon })
  const reset = useMutation({
    mutationFn: resetStremioAddonToken,
    onSuccess: (install) => {
      queryClient.setQueryData(queryKeys.stremioAddon, install)
      toast.success(t('stremioResetDone'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('stremioResetFailed')),
  })
  const install = addon.data

  async function copy() {
    if (!install) return
    await navigator.clipboard.writeText(install.manifestUrl)
    toast.success(t('stremioLinkCopied'))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('stremioAddon')}</CardTitle>
        <CardDescription>{t('stremioAddonDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <label htmlFor="settings-stremio-manifest" className="grid gap-2 text-sm">
          {t('stremioManifestUrl')}
          <Input
            id="settings-stremio-manifest"
            readOnly
            value={install?.manifestUrl ?? ''}
            placeholder={addon.isPending ? '…' : ''}
            onFocus={(event) => event.target.select()}
            className="font-mono text-xs"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {install ? (
            <a href={install.installUrl} className={buttonVariants()}>
              <ExternalLink />
              {t('stremioInstall')}
            </a>
          ) : null}
          <Button variant="outline" onClick={() => void copy()} disabled={!install}>
            <Copy />
            {t('stremioCopyLink')}
          </Button>
          <Button variant="ghost" onClick={() => reset.mutate()} disabled={!install || reset.isPending}>
            {reset.isPending ? <LoaderCircle className="animate-spin" /> : <RotateCcw />}
            {t('stremioReset')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function ConnectorSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const connectors = useQuery({
    queryKey: queryKeys.connectors.root,
    queryFn: async () => (await listConnectors()).items,
  })
  const douban = connectors.data?.find((item) => item.kind === 'douban') ?? null

  const refreshConnectors = () => queryClient.invalidateQueries({ queryKey: queryKeys.connectors.root })

  const setEnabled = useMutation({
    mutationFn: async (input: { id: string; enabled: boolean }) =>
      updateConnector(input.id, { enabled: input.enabled }),
    onSuccess: refreshConnectors,
    onError: (error) => toast.error(error instanceof Error ? error.message : t('connectorUpdateFailed')),
  })

  const remove = useMutation({
    mutationFn: (input: { id: string }) => deleteConnector(input.id),
    onSuccess: async () => {
      await refreshConnectors()
      toast.success(t('connectorDeleted'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('connectorDeleteFailed')),
  })

  const sync = useMutation({
    mutationFn: syncConnector,
    onSuccess: async () => {
      await refreshConnectors()
      toast.success(t('connectorSyncQueued'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('connectorSyncFailed')),
  })

  function connectorActions(item: ConnectorSummary) {
    return {
      syncing: sync.isPending && sync.variables === item.id,
      removing: remove.isPending && remove.variables?.id === item.id,
      onSync: () => sync.mutate(item.id),
      onRemove: () => remove.mutate({ id: item.id }),
      onEnabledChange: (enabled: boolean) => setEnabled.mutate({ id: item.id, enabled }),
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('connectors')}</CardTitle>
        <CardDescription>{t('connectorsDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 lg:grid-cols-2">
        <ConnectorCard
          icon={<Plug className="size-5" />}
          title={t('douban')}
          description={t('doubanConnectorDescription')}
          connector={douban}
          actions={douban ? connectorActions(douban) : null}
          configure={<DoubanConnectorDialog connector={douban} onSaved={refreshConnectors} />}
        />
        {musicConnectorUiModules.map(({ kind, Icon, titleKey, descriptionKey, Configure }) => {
          const connector = connectors.data?.find((item) => item.kind === kind) ?? null
          return (
            <ConnectorCard
              key={kind}
              icon={<Icon className="size-5" />}
              title={t(titleKey)}
              description={t(descriptionKey)}
              connector={connector}
              actions={connector ? connectorActions(connector) : null}
              configure={<Configure connector={connector} onChanged={refreshConnectors} />}
            />
          )
        })}
      </CardContent>
    </Card>
  )
}

function ConnectorCard({
  icon,
  title,
  description,
  connector,
  actions,
  configure,
}: {
  icon: ReactNode
  title: string
  description: string
  connector: ConnectorSummary | null
  actions: {
    syncing: boolean
    removing: boolean
    onSync: () => void
    onRemove: () => void
    onEnabledChange: (enabled: boolean) => void
  } | null
  configure: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-4 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-medium">{title}</div>
          <div className="mt-1 text-muted-foreground text-sm">{description}</div>
        </div>
        {connector ? (
          <Switch checked={connector.enabled} onCheckedChange={actions?.onEnabledChange} aria-label={t('enabled')} />
        ) : null}
      </div>
      {connector ? (
        <div className="grid gap-1 rounded-lg bg-muted/50 p-3 text-sm">
          <div className="font-medium">{connector.displayName}</div>
          <div className="text-muted-foreground">
            {t('lastSynced')}:{' '}
            {connector.lastSyncedAt ? new Date(connector.lastSyncedAt).toLocaleString() : t('neverSynced')}
          </div>
          {connector.lastError ? <div className="text-destructive">{connector.lastError}</div> : null}
        </div>
      ) : (
        <div className="text-muted-foreground text-sm">{t('connectorNotConfigured')}</div>
      )}
      <div className="flex flex-wrap gap-2">
        {configure}
        {connector ? (
          <>
            <Button variant="secondary" onClick={actions?.onSync} disabled={actions?.syncing || actions?.removing}>
              {actions?.syncing ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              {t('syncNow')}
            </Button>
            <Button variant="ghost" onClick={actions?.onRemove} disabled={actions?.removing || actions?.syncing}>
              {actions?.removing ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
              {t('delete')}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )
}

function DoubanConnectorDialog({
  connector,
  onSaved,
}: {
  connector: ConnectorSummary | null
  onSaved: () => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [profileId, setProfileId] = useState('')

  useEffect(() => {
    if (open) setProfileId(connector?.externalAccountId ?? '')
  }, [connector, open])

  const save = useMutation({
    mutationFn: () => saveDoubanConnector({ profileId, enabled: connector?.enabled ?? true }),
    onSuccess: async () => {
      await onSaved()
      setOpen(false)
      toast.success(t('connectorSaved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('connectorSaveFailed')),
  })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant={connector ? 'outline' : 'default'} />}>
        <Settings2 />
        {connector ? t('configure') : t('connect')}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('doubanConnector')}</DialogTitle>
          <DialogDescription>{t('doubanConnectorDialogDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            save.mutate()
          }}
        >
          <label htmlFor="settings-douban-profile" className="grid gap-2 text-sm">
            {t('doubanProfile')}
            <Input
              id="settings-douban-profile"
              value={profileId}
              onChange={(event) => setProfileId(event.target.value)}
              placeholder={t('doubanProfilePlaceholder')}
              required
            />
          </label>
          <DialogFooter>
            <Button type="submit" disabled={!profileId.trim() || save.isPending}>
              {save.isPending ? <LoaderCircle className="animate-spin" /> : null}
              {t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
