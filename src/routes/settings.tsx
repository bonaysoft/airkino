import type { ConnectorSummary, CreatedAppPassword } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell,
  Copy,
  Download,
  KeyRound,
  Link2,
  LoaderCircle,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  Tv,
  UserRound,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { toast } from 'sonner'
import { AdminBar, fromNow } from '@/components/admin/admin-ui'
import { Button } from '@/components/ui/button'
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
import { AccountSettings, Row, SettingsCard } from '@/features/account/account-settings'
import { musicConnectorUiModules } from '@/features/music-connectors/registry'
import { NotificationSettings } from '@/features/notifications/member-notifications'
import { usePlayerPreferences, useSetDefaultPlayer } from '@/hooks/use-playback-queries'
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
import { PLAYER_NAMES, PLAYERS } from '@/lib/players'
import { queryKeys } from '@/lib/query-keys'
import { cn } from '@/lib/utils'

type SettingsSectionId = 'players' | 'imports' | 'notify' | 'me'

const SECTIONS: Array<{ id: SettingsSectionId; labelKey: string; icon: typeof Tv }> = [
  { id: 'players', labelKey: 'settingsPlayers', icon: Tv },
  { id: 'imports', labelKey: 'settingsImports', icon: Download },
  { id: 'notify', labelKey: 'notifyTitle', icon: Bell },
  { id: 'me', labelKey: 'accountTitle', icon: UserRound },
]

/**
 * Settings (settings.html), the avatar at the bottom of the sidebar: players, imports,
 * notifications and the account, with a section index on the left.
 */
export function SettingsPage() {
  const { t } = useTranslation()
  const { hash } = useLocation()
  const current = SECTIONS.find((section) => `#${section.id}` === hash)?.id ?? 'players'
  return (
    <>
      <AdminBar title={t('settings')} />
      <main className="grid w-full min-w-0 max-w-[1180px] gap-8 px-4 pt-5 pb-14 sm:px-8 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12 lg:px-[56px]">
        <nav
          aria-label={t('settings')}
          className="airkino-x-scroll -mx-4 flex gap-0.5 overflow-x-auto px-4 lg:sticky lg:top-[84px] lg:mx-0 lg:flex-col lg:self-start lg:overflow-visible lg:px-0"
        >
          {SECTIONS.map(({ id, labelKey, icon: Icon }) => (
            <a
              key={id}
              href={`#${id}`}
              aria-current={id === current ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-2.5 rounded-[10px] px-3 py-[9px] font-medium text-[15px] text-ink-2 transition-colors hover:text-ink [&_svg]:size-4',
                id === current && 'bg-glass-hover text-ink',
              )}
            >
              <Icon aria-hidden="true" />
              {t(labelKey)}
            </a>
          ))}
        </nav>
        <div className="min-w-0">
          <SettingsSection id="players" title={t('settingsPlayers')} description={t('settingsPlayersDescription')}>
            <PlayerSettings />
          </SettingsSection>
          <SettingsSection id="imports" title={t('settingsImports')} description={t('connectorsDescription')}>
            <ConnectorSettings />
          </SettingsSection>
          <SettingsSection id="notify" title={t('notifyTitle')} description={t('notifyMemberLead')}>
            <NotificationSettings />
          </SettingsSection>
          <SettingsSection id="me" title={t('accountTitle')}>
            <AccountSettings />
          </SettingsSection>
        </div>
      </main>
    </>
  )
}

function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: SettingsSectionId
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mb-12 scroll-mt-[84px]">
      <h2 id={`${id}-title`} className="font-bold text-[22px] text-ink">
        {title}
      </h2>
      {description ? <p className="mt-1.5 max-w-[66ch] text-[14px] text-ink-3 leading-[1.6]">{description}</p> : null}
      <div className="mt-[18px] grid gap-3">{children}</div>
    </section>
  )
}

const smallButtonClassName =
  'inline-flex h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] bg-glass-hover px-2.5 font-semibold text-[13px] text-ink transition-colors hover:bg-ink/20 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5'

/** A value to copy (settings.html `.field`): the text and a Copy button. */
function CopyField({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  const { t } = useTranslation()
  return (
    <span className="flex h-[38px] min-w-0 max-w-full items-center gap-2 rounded-[10px] border border-line bg-ground/50 pr-1.5 pl-3.5">
      <input
        readOnly
        aria-label={label}
        value={value}
        onFocus={(event) => event.target.select()}
        className="w-[min(300px,52vw)] min-w-0 truncate bg-transparent font-medium font-mono text-[13px] text-ink outline-none"
      />
      <button type="button" className={smallButtonClassName} onClick={onCopy} disabled={!value}>
        <Copy aria-hidden="true" />
        {t('copy')}
      </button>
    </span>
  )
}

async function copyText(value: string, done: string) {
  await navigator.clipboard.writeText(value)
  toast.success(done)
}

/** Settings › Players: Jellyfin players, app passwords, Stremio and the web's default player. */
function PlayerSettings() {
  const { t } = useTranslation()
  const serverAddress = `${window.location.origin}/jellyfin`
  return (
    <>
      <SettingsCard>
        <Row
          icon={<Link2 />}
          title={t('jellyfinServerAddress')}
          actions={
            <CopyField
              label={t('jellyfinServerAddress')}
              value={serverAddress}
              onCopy={() => void copyText(serverAddress, t('copied'))}
            />
          }
        >
          {t('settingsServerAddressHint')}
        </Row>
        <AppPasswords />
      </SettingsCard>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {PLAYER_APPS.map((app) => (
          <li key={app.name} className="rounded-xl bg-glass p-3.5 text-[13px] text-ink-3 leading-[1.5]">
            <b className="mb-1 block font-semibold text-[14px] text-ink">{app.name ?? t(app.nameKey)}</b>
            {t(app.stepsKey)}
          </li>
        ))}
      </ul>
      <SettingsCard>
        <StremioRow />
        <DefaultPlayerRow />
      </SettingsCard>
    </>
  )
}

const PLAYER_APPS: Array<{ name?: string; nameKey: string; stepsKey: string }> = [
  { name: 'Infuse', nameKey: '', stepsKey: 'settingsAppInfuse' },
  { name: 'Jellyfin / Swiftfin', nameKey: '', stepsKey: 'settingsAppJellyfin' },
  { nameKey: 'settingsAppTvBox', stepsKey: 'settingsAppTvBoxSteps' },
  { name: 'Stremio', nameKey: '', stepsKey: 'settingsAppStremio' },
]

/** App passwords: one per player, each revoked on its own; a new one is shown once. */
function AppPasswords() {
  const { t, i18n } = useTranslation()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const appPasswords = useQuery({ queryKey: queryKeys.appPasswords, queryFn: listAppPasswords })
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.appPasswords })
  const revoke = useMutation({
    mutationFn: deleteAppPassword,
    onSuccess: async () => {
      await refresh()
      toast.success(t('appPasswordRevoked'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('appPasswordRevokeFailed')),
  })

  return (
    <>
      <Row icon={<KeyRound />} title={t('settingsAppPasswords')} actions={<NewAppPasswordDialog onCreated={refresh} />}>
        {t('settingsAppPasswordsHint', { name: user.name })}
      </Row>
      {(appPasswords.data ?? []).map((item) => (
        <Row
          key={item.id}
          title={item.name}
          actions={
            <button
              type="button"
              className={smallButtonClassName}
              onClick={() => revoke.mutate(item.id)}
              disabled={revoke.isPending && revoke.variables === item.id}
            >
              {revoke.isPending && revoke.variables === item.id ? (
                <LoaderCircle className="animate-spin" aria-hidden="true" />
              ) : null}
              {t('revoke')}
            </button>
          }
        >
          {item.lastUsedAt
            ? t('settingsAppPasswordUsed', { when: fromNow(item.lastUsedAt, i18n.language) })
            : t('appPasswordNeverUsed')}
        </Row>
      ))}
      {appPasswords.data?.length === 0 ? <Row title={t('noAppPasswords')} /> : null}
    </>
  )
}

function NewAppPasswordDialog({ onCreated }: { onCreated: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [created, setCreated] = useState<CreatedAppPassword | null>(null)
  const create = useMutation({
    mutationFn: () => createAppPassword(name.trim()),
    onSuccess: async (result) => {
      setCreated(result)
      await onCreated()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('appPasswordCreateFailed')),
  })

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) {
      setName('')
      setCreated(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<button type="button" className={smallButtonClassName} />}>
        <Plus aria-hidden="true" />
        {t('settingsNewAppPassword')}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {created ? t('appPasswordCreated', { name: created.name }) : t('settingsNewAppPasswordTitle')}
          </DialogTitle>
          <DialogDescription>{created ? t('appPasswordShownOnce') : t('settingsNewAppPasswordHint')}</DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <CopyField
              label={t('settingsAppPasswords')}
              value={created.password}
              onCopy={() => void copyText(created.password, t('copied'))}
            />
            <DialogFooter>
              <Button type="button" onClick={() => changeOpen(false)}>
                {t('done')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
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
              autoFocus
            />
            <DialogFooter>
              <Button type="submit" disabled={!name.trim() || create.isPending}>
                {create.isPending ? <LoaderCircle className="animate-spin" /> : null}
                {t('generateAppPassword')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The member's Stremio addon link: copy it into Stremio, or reset it so the old one stops working. */
function StremioRow() {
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
  return (
    <Row
      icon={<Tv />}
      title={t('stremioAddon')}
      actions={
        <>
          <CopyField
            label={t('stremioManifestUrl')}
            value={install?.manifestUrl ?? ''}
            onCopy={() => install && void copyText(install.manifestUrl, t('stremioLinkCopied'))}
          />
          <button
            type="button"
            className={smallButtonClassName}
            onClick={() => reset.mutate()}
            disabled={!install || reset.isPending}
          >
            {reset.isPending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
            {t('stremioReset')}
          </button>
        </>
      }
    >
      {t('settingsStremioHint')}
    </Row>
  )
}

/** What Play does on a title page; a version the browser cannot play still goes to an external player. */
function DefaultPlayerRow() {
  const { t } = useTranslation()
  const preferences = usePlayerPreferences()
  const setDefault = useSetDefaultPlayer()
  const value = preferences.data?.defaultPlayer ?? 'web'
  return (
    <Row
      icon={<Play />}
      title={t('settingsDefaultPlayer')}
      actions={
        <fieldset className="inline-flex rounded-[10px] bg-glass p-[3px]" disabled={!preferences.data}>
          <legend className="sr-only">{t('settingsDefaultPlayer')}</legend>
          {PLAYERS.map((player) => (
            <label
              key={player}
              className={cn(
                'grid h-8 cursor-pointer place-items-center rounded-lg px-3.5 font-semibold text-[13px] text-ink-2 transition-colors hover:text-ink has-focus-visible:outline-2 has-focus-visible:outline-brand',
                value === player && 'bg-glass-hover text-ink',
              )}
            >
              <input
                type="radio"
                name="default-player"
                value={player}
                checked={value === player}
                onChange={() => setDefault.mutate(player)}
                className="sr-only"
              />
              {player === 'web' ? t('settingsPlayerBrowser') : PLAYER_NAMES[player]}
            </label>
          ))}
        </fieldset>
      }
    >
      {t('settingsDefaultPlayerHint')}
    </Row>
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
    <div className="grid gap-3 lg:grid-cols-2">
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
    </div>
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
