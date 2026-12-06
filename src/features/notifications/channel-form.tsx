import {
  isNotificationSecretField,
  MEMBER_NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNEL_KINDS,
  type NotificationChannel,
  type NotificationChannelConfig,
  type NotificationChannelKind,
  type NotificationEvent,
  type NotificationLanguage,
  type NotificationWebhookSecret,
} from '@shared/types/notifications'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Bell, BellRing, Check, Copy, Eye, Link2, Mail, MessageSquare, MessagesSquare, Send } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DotLabel } from '@/components/admin/admin-ui'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type ConfigField = keyof NotificationChannelConfig

interface KindMeta {
  name: string
  icon: ReactNode
  fields: Array<{ key: ConfigField; optional?: boolean; secret?: boolean; placeholder?: string }>
}

/** The channel kinds, in the order admin-notify.html lists them. */
export const CHANNEL_KINDS: Record<NotificationChannelKind, KindMeta> = {
  telegram: {
    name: 'Telegram',
    icon: <Send />,
    fields: [
      { key: 'botToken', secret: true, placeholder: '123456:ABC-DEF…' },
      { key: 'chatId', placeholder: '-1001234567890' },
    ],
  },
  bark: {
    name: 'Bark',
    icon: <BellRing />,
    fields: [
      { key: 'deviceKey', secret: true },
      { key: 'serverUrl', optional: true, placeholder: 'https://api.day.app' },
    ],
  },
  wecom: {
    name: 'WeCom',
    icon: <MessageSquare />,
    fields: [{ key: 'url', secret: true, placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…' }],
  },
  email: { name: 'Email', icon: <Mail />, fields: [{ key: 'email', placeholder: 'name@example.com' }] },
  ntfy: {
    name: 'ntfy',
    icon: <Bell />,
    fields: [
      { key: 'topic', placeholder: 'airkino' },
      { key: 'serverUrl', optional: true, placeholder: 'https://ntfy.sh' },
      { key: 'token', optional: true, secret: true },
    ],
  },
  discord: {
    name: 'Discord',
    icon: <MessagesSquare />,
    fields: [{ key: 'url', secret: true, placeholder: 'https://discord.com/api/webhooks/…' }],
  },
  webhook: { name: 'Webhook', icon: <Link2 />, fields: [{ key: 'url', placeholder: 'https://hooks.example/airkino' }] },
}

/** A kind's display name; WeCom and email are translated. */
export function useKindName() {
  const { t } = useTranslation()
  return (kind: NotificationChannelKind) => {
    if (kind === 'wecom') return t('notifyKindWecom')
    if (kind === 'email') return t('notifyKindEmail')
    return CHANNEL_KINDS[kind].name
  }
}

/** The channel's language follows the interface it was set up in. */
export function notificationLanguage(language: string): NotificationLanguage {
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** The line under a channel's name: where it sends to, without its secrets. */
export function channelTarget(channel: Pick<NotificationChannel, 'kind' | 'config'>): string {
  const { config } = channel
  switch (channel.kind) {
    case 'telegram':
      return config.chatId ?? ''
    case 'email':
      return config.email ?? ''
    case 'ntfy':
      return `${(config.serverUrl || 'https://ntfy.sh').replace(/^https?:\/\//, '')}/${config.topic ?? ''}`
    case 'bark':
      return (config.serverUrl || 'https://api.day.app').replace(/^https?:\/\//, '')
    case 'webhook':
    case 'discord':
    case 'wecom':
      return config.url ? hostOf(config.url) : ''
  }
}

function hostOf(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
  } catch {
    return url
  }
}

const pickerButton =
  'flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-ground-raise font-semibold text-[13px] text-ink-2 transition-colors hover:border-ink-3 hover:text-ink [&_svg]:size-5'

/** The seven kinds to choose from when adding a channel. */
export function KindPicker({ onPick }: { onPick: (kind: NotificationChannelKind) => void }) {
  const { t } = useTranslation()
  const kindName = useKindName()
  return (
    <fieldset className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      <legend className="sr-only">{t('notifyChooseKind')}</legend>
      {NOTIFICATION_CHANNEL_KINDS.map((kind) => (
        <button key={kind} type="button" className={pickerButton} onClick={() => onPick(kind)}>
          {CHANNEL_KINDS[kind].icon}
          {kindName(kind)}
        </button>
      ))}
    </fieldset>
  )
}

/**
 * What an edit form starts from: a saved channel's settings without its credentials, which the
 * API only returns masked. A credential left empty keeps the saved one.
 */
export function editableConfig(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig | undefined,
): NotificationChannelConfig {
  return Object.fromEntries(
    Object.entries(config ?? {}).filter(([field]) => !isNotificationSecretField(kind, field as ConfigField)),
  )
}

/**
 * The fields a kind needs, with a hint on where to find each. `stored` is the saved channel's
 * masked settings: a credential it has shows its mask and may be left empty.
 */
export function ChannelFields({
  kind,
  config,
  stored,
  onChange,
  idPrefix,
}: {
  kind: NotificationChannelKind
  config: NotificationChannelConfig
  stored?: NotificationChannelConfig
  onChange: (config: NotificationChannelConfig) => void
  idPrefix: string
}) {
  const { t } = useTranslation()
  return (
    <>
      {CHANNEL_KINDS[kind].fields.map((field) => {
        const id = `${idPrefix}-${field.key}`
        const saved = isNotificationSecretField(kind, field.key) ? stored?.[field.key] : undefined
        return (
          <Field key={field.key}>
            <FieldLabel htmlFor={id}>
              {t(`notifyField_${field.key}`)}
              {field.optional ? <span className="font-normal text-ink-3"> · {t('notifyOptional')}</span> : null}
            </FieldLabel>
            <Input
              id={id}
              value={config[field.key] ?? ''}
              placeholder={saved ?? field.placeholder}
              autoComplete="off"
              spellCheck={false}
              type={field.key === 'email' ? 'email' : 'text'}
              onChange={(event) => onChange({ ...config, [field.key]: event.target.value })}
            />
            <FieldDescription>
              {saved ? t('notifySecretKept') : t(`notifyHint_${kind}_${field.key}`, { defaultValue: '' })}
            </FieldDescription>
          </Field>
        )
      })}
    </>
  )
}

/** Whether every required field of the kind has a value, typed or already saved. */
export function channelComplete(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
  stored?: NotificationChannelConfig,
): boolean {
  return CHANNEL_KINDS[kind].fields.every(
    (field) =>
      field.optional ||
      Boolean(config[field.key]?.trim()) ||
      (isNotificationSecretField(kind, field.key) && Boolean(stored?.[field.key])),
  )
}

const secretButton =
  'inline-flex h-[30px] items-center gap-1.5 rounded-[7px] bg-glass-hover px-2.5 font-semibold text-[12px] text-ink disabled:opacity-60 [&_svg]:size-3.5'

/**
 * A webhook's signing secret and how a receiver checks it. It shows masked; "Show" fetches it
 * once so it can be copied into the receiver.
 */
export function WebhookSecret({ hint, reveal }: { hint: string; reveal: () => Promise<NotificationWebhookSecret> }) {
  const { t } = useTranslation()
  const [secret, setSecret] = useState<string | null>(null)
  const show = useMutation({
    mutationFn: reveal,
    onSuccess: (result) => setSecret(result.secret),
    onError: (error) => toast.error(error instanceof Error ? error.message : t('notifySecretRevealFailed')),
  })
  return (
    <div className="grid gap-2 rounded-xl border border-line bg-ground-raise p-3 text-[13px]">
      <div className="font-semibold text-ink">{t('notifyWebhookSecret')}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink">{secret ?? hint}</code>
        {secret ? (
          <button
            type="button"
            className={secretButton}
            onClick={() => {
              void navigator.clipboard.writeText(secret).then(() => toast.success(t('copied')))
            }}
          >
            <Copy />
            {t('copy')}
          </button>
        ) : (
          <button type="button" className={secretButton} disabled={show.isPending} onClick={() => show.mutate()}>
            <Eye />
            {t('notifySecretShow')}
          </button>
        )}
      </div>
      <p className="text-ink-3 leading-relaxed">{t('notifyWebhookVerify')}</p>
      <pre className="overflow-x-auto rounded-lg bg-glass p-2.5 font-mono text-[11px] text-ink-2 leading-relaxed">
        {
          'expected = "sha256=" + hex(HMAC_SHA256(secret, X-Airkino-Timestamp + "." + rawBody))\nvalid = constantTimeEqual(expected, X-Airkino-Signature)\n      && abs(now - X-Airkino-Timestamp) < 300'
        }
      </pre>
    </div>
  )
}

/** A 22px check box of the matrix (admin-notify.html `.ck2`). */
export function MatrixCheck({
  checked,
  label,
  disabled,
  onToggle,
}: {
  checked: boolean
  label: string
  disabled?: boolean
  onToggle: () => void
}) {
  return (
    <label className={cn('inline-grid cursor-pointer place-items-center', disabled && 'cursor-default opacity-50')}>
      <input
        type="checkbox"
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={onToggle}
      />
      <span
        aria-hidden="true"
        className={cn(
          'grid size-[22px] place-items-center rounded-[6px] border-2 border-ink-3 transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-brand peer-focus-visible:outline-offset-2 [&_svg]:size-3.5',
          checked && 'border-brand bg-brand text-brand-ink',
        )}
      >
        {checked ? <Check strokeWidth={3} /> : null}
      </span>
    </label>
  )
}

export function isMemberEventKey(event: NotificationEvent): boolean {
  return (MEMBER_NOTIFICATION_EVENTS as readonly string[]).includes(event)
}

/** Healthy with today's count, failing with why, or not used yet. */
export function ChannelStatus({ channel }: { channel: NotificationChannel }) {
  const { t } = useTranslation()
  if (channel.lastError) {
    return (
      <span title={channel.lastError} className="flex min-w-0 items-center gap-[7px] text-[13px] text-ink-2">
        <i aria-hidden="true" className="size-2 flex-none rounded-full bg-in-flight" />
        <span className="min-w-0 truncate">{t('notifyStatusFailing', { error: channel.lastError })}</span>
      </span>
    )
  }
  if (!channel.lastSentAt) return <DotLabel tone="off">{t('notifyStatusUnused')}</DotLabel>
  return <DotLabel tone="ok">{t('notifyStatusOk', { count: channel.sentToday })}</DotLabel>
}

/** Sends a test and says how it went. */
export function useTestChannel(
  send: () => Promise<{ ok: boolean; error: string | null }>,
  refresh: readonly unknown[],
) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: send,
    onSuccess: (result) => {
      if (result.ok) toast.success(t('notifyTestSent'))
      else toast.error(t('notifyTestFailed', { error: result.error }))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('notifyTestFailed', { error: '' })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: refresh }),
  })
}
