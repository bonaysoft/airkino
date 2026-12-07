import type { PageOfItems } from './common'
export const NOTIFICATION_CHANNEL_KINDS = ['telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook'] as const
export type NotificationChannelKind = (typeof NOTIFICATION_CHANNEL_KINDS)[number]

export const NOTIFICATION_EVENTS = [
  'request-pending',
  'request-approved',
  'request-completed',
  'request-rejected',
  'new-episode',
  'new-book',
  'new-works',
  'list-sync-finished',
  'connector-expired',
  'fulfilment-failed',
  'download-failed',
  'health',
  'storage-scan-finished',
  'metadata-refresh-finished',
  'background-task-failed',
] as const
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number]

export const MEMBER_NOTIFICATION_EVENTS = [
  'request-approved',
  'request-completed',
  'request-rejected',
  'new-episode',
  'new-book',
  'new-works',
  'list-sync-finished',
  'connector-expired',
  'download-failed',
] as const satisfies readonly NotificationEvent[]
export type MemberNotificationEvent = (typeof MEMBER_NOTIFICATION_EVENTS)[number]

export const NOTIFICATION_REQUESTER_TARGET = 'requester'

export const NOTIFICATION_LANGUAGES = ['zh', 'en'] as const
export const NOTIFICATION_DELIVERY_STATUSES = ['pending', 'sending', 'sent', 'failed'] as const
export type NotificationLanguage = (typeof NOTIFICATION_LANGUAGES)[number]

export interface NotificationChannelConfig {
  botToken?: string
  chatId?: string
  serverUrl?: string
  deviceKey?: string
  url?: string
  email?: string
  topic?: string
  token?: string
  secret?: string
}

export const NOTIFICATION_SECRET_FIELDS = {
  telegram: ['botToken'],
  bark: ['deviceKey'],
  wecom: ['url'],
  email: [],
  ntfy: ['token'],
  discord: ['url'],
  webhook: ['secret'],
} as const satisfies Record<NotificationChannelKind, readonly (keyof NotificationChannelConfig)[]>

export const NOTIFICATION_SECRET_MASK = '••••'

export function isNotificationSecretField(kind: NotificationChannelKind, field: keyof NotificationChannelConfig) {
  return (NOTIFICATION_SECRET_FIELDS[kind] as readonly string[]).includes(field)
}

export interface NotificationChannel {
  id: string
  kind: NotificationChannelKind
  label: string
  config: NotificationChannelConfig
  language: NotificationLanguage
  sentToday: number
  lastSentAt: string | null
  lastError: string | null
  createdAt: string
}

export interface NotificationChannelInput {
  kind: NotificationChannelKind
  label: string
  config: NotificationChannelConfig
  language: NotificationLanguage
}

export interface NotificationRoutes {
  routes: Array<{ event: NotificationEvent; targets: string[] }>
}

export interface MemberNotificationSettings {
  channel: NotificationChannel | null
  events: MemberNotificationEvent[]
}

export interface MemberNotificationInput {
  kind: NotificationChannelKind
  config: NotificationChannelConfig
  language: NotificationLanguage
  events: MemberNotificationEvent[]
}

export interface NotificationWebhookSecret {
  secret: string
}

export interface NotificationTestResult {
  ok: boolean
  error: string | null
}

export interface NotificationTest extends NotificationTestResult {
  id: string
  sentAt: string
}

export interface InboxMessage {
  id: string
  event: NotificationEvent
  title: string
  text: string
  link: string | null
  read: boolean
  createdAt: string
}

export interface InboxPage extends PageOfItems<InboxMessage> {
  unreadCount: number
}
