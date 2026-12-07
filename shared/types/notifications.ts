// ─── Notifications ──────────────────────────────────────────────────────────

/** Where a notification can be sent (admin-notify.html). */
export const NOTIFICATION_CHANNEL_KINDS = ['telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook'] as const
export type NotificationChannelKind = (typeof NOTIFICATION_CHANNEL_KINDS)[number]

/** What can be notified, in the order of the admin matrix. */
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

/**
 * The events that can go to the member they concern, on the channel they bound: the one who made
 * the request, the member following the author, artist or series, or the one whose list or
 * connected account it is.
 */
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

/** The matrix column that stands for "the requester's own channel". */
export const NOTIFICATION_REQUESTER_TARGET = 'requester'

/** The language a channel's messages are written in. */
export const NOTIFICATION_LANGUAGES = ['zh', 'en'] as const
/** Where a notification on its way to a channel stands. */
export const NOTIFICATION_DELIVERY_STATUSES = ['pending', 'sending', 'sent', 'failed'] as const
export type NotificationLanguage = (typeof NOTIFICATION_LANGUAGES)[number]

/**
 * A channel's settings, by kind: Telegram (botToken, chatId), Bark (serverUrl, deviceKey),
 * WeCom and Discord (url), email (email), ntfy (serverUrl, topic, token) and webhook (url, secret).
 */
export interface NotificationChannelConfig {
  botToken?: string
  chatId?: string
  serverUrl?: string
  deviceKey?: string
  url?: string
  email?: string
  topic?: string
  token?: string
  /** Webhook only: the key its signatures are made with; Airkino generates it. */
  secret?: string
}

/**
 * The settings of each kind that are credentials. They are stored encrypted, come back from the
 * API masked (`••••` and their last four characters), and an empty value on an update keeps them.
 */
export const NOTIFICATION_SECRET_FIELDS = {
  telegram: ['botToken'],
  bark: ['deviceKey'],
  wecom: ['url'],
  email: [],
  ntfy: ['token'],
  discord: ['url'],
  webhook: ['secret'],
} as const satisfies Record<NotificationChannelKind, readonly (keyof NotificationChannelConfig)[]>

/** How a stored credential is shown: this prefix and its last four characters. */
export const NOTIFICATION_SECRET_MASK = '••••'

export function isNotificationSecretField(kind: NotificationChannelKind, field: keyof NotificationChannelConfig) {
  return (NOTIFICATION_SECRET_FIELDS[kind] as readonly string[]).includes(field)
}

export interface NotificationChannel {
  id: string
  kind: NotificationChannelKind
  label: string
  /** The kind's settings; its credentials (NOTIFICATION_SECRET_FIELDS) are masked. */
  config: NotificationChannelConfig
  language: NotificationLanguage
  /** How many notifications it delivered since midnight (UTC). */
  sentToday: number
  lastSentAt: string | null
  /** The last delivery's failure, until one succeeds again. */
  lastError: string | null
  createdAt: string
}

export interface NotificationChannelInput {
  kind: NotificationChannelKind
  label: string
  config: NotificationChannelConfig
  language: NotificationLanguage
}

/** The event × channel matrix: for each event, the channel ids (and "requester") it goes to. */
export interface NotificationRoutes {
  routes: Array<{ event: NotificationEvent; targets: string[] }>
}

/** A member's own channel and the events they want on it (settings.html#notify). */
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

/** A webhook channel's signing secret, shown on request so a receiver can be set up. */
export interface NotificationWebhookSecret {
  secret: string
}

/** The outcome of "send a test". */
export interface NotificationTestResult {
  ok: boolean
  error: string | null
}

// ─── Inbox ──────────────────────────────────────────────────────────────────

/** One message in a member's inbox, written in the language they read Airkino in. */
export interface InboxMessage {
  id: string
  event: NotificationEvent
  title: string
  text: string
  /** The Airkino page the message is about, as a path, or null. */
  link: string | null
  read: boolean
  createdAt: string
}

/** A page of the inbox, newest first, with how many messages are unread in all. */
export interface InboxPage {
  items: InboxMessage[]
  unreadCount: number
  /** Pass as `before` to read the next, older page; null on the last page. */
  nextCursor: string | null
}
