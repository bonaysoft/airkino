// What the notifications module reads and writes through: its channels and deliveries, the
// services that carry a message, and the queue that sends one later.
import type {
  MemberNotificationEvent,
  NotificationChannelConfig,
  NotificationChannelKind,
  NotificationEvent,
  NotificationLanguage,
} from '@shared/types/notifications'
import type { NotificationMessage, NotificationPayload } from './domain/notifications'

// ─── Notifications ──────────────────────────────────────────────────────────

/** A notification channel: an administrator's (userId null) or a member's own. */
export interface NotificationChannelRecord {
  id: string
  userId: string | null
  kind: NotificationChannelKind
  label: string
  /** The settings stored in the clear: everything but the kind's credentials. */
  config: NotificationChannelConfig
  /** The kind's credentials (NOTIFICATION_SECRET_FIELDS), sealed; opened only to send. */
  secretsEncrypted: string | null
  /** The credentials masked, for showing them without opening them. */
  secretHints: NotificationChannelConfig
  language: NotificationLanguage
  /** A member's channel: the events they want on it. Null on an administrator's channel. */
  events: MemberNotificationEvent[] | null
  createdAt: number
  updatedAt: number
  lastSentAt: number | null
  lastError: string | null
}

export type NotificationDeliveryStatus = 'pending' | 'sending' | 'sent' | 'failed'

/** One notification on its way to one channel. */
export interface NotificationDeliveryRecord {
  id: string
  channelId: string
  event: NotificationEvent
  /** Deliveries with the same key wait together and go out as one (new episodes of a season). */
  groupKey: string | null
  payload: NotificationPayload
  status: NotificationDeliveryStatus
  attempts: number
  deliverAfter: number
  createdAt: number
  sentAt: number | null
  error: string | null
}

export interface NotificationsRepo {
  /** The administrators' channels, oldest first. */
  listChannels(): Promise<NotificationChannelRecord[]>
  getChannel(id: string): Promise<NotificationChannelRecord | null>
  getMemberChannel(userId: string): Promise<NotificationChannelRecord | null>
  saveChannel(record: NotificationChannelRecord): Promise<void>
  deleteChannel(id: string): Promise<void>
  /** Records a delivery's outcome on its channel: the time it was sent, or why it failed. */
  recordChannelResult(id: string, result: { ok: boolean; error: string | null }, now: number): Promise<void>
  /** Deliveries sent since `since`, by channel id. */
  countSentSince(since: number): Promise<Record<string, number>>
  /** Stores a delivery; false when one with its id is already stored, so nothing is. */
  createDelivery(record: NotificationDeliveryRecord): Promise<boolean>
  /** A delivery with this group key still waiting to go to this channel. */
  findWaitingGroup(channelId: string, groupKey: string): Promise<NotificationDeliveryRecord | null>
  updateDeliveryPayload(id: string, payload: NotificationPayload): Promise<void>
  getDelivery(id: string): Promise<NotificationDeliveryRecord | null>
  /** Takes a pending delivery for sending; false when another worker took it first. */
  claimDelivery(id: string): Promise<boolean>
  finishDelivery(
    id: string,
    patch: Pick<NotificationDeliveryRecord, 'status' | 'attempts' | 'error' | 'sentAt' | 'deliverAfter'>,
  ): Promise<void>
  /** Pending deliveries due before `before`, oldest first. */
  listDueDeliveries(before: number, limit: number): Promise<NotificationDeliveryRecord[]>
}

/** Sends one message through a channel. Throws with a readable reason when the channel refuses. */
export interface NotifierGateway {
  send(
    channel: Pick<NotificationChannelRecord, 'kind' | 'config'>,
    message: NotificationMessage,
    envelope: { id: string; event: NotificationEvent | 'test'; payload: NotificationPayload; sentAt: number },
  ): Promise<void>
}

/** Sends a delivery in the background, after `delaySeconds`. */
export interface NotificationQueue {
  enqueue(deliveryId: string, delaySeconds?: number): Promise<void>
}

/** What the notifications module gives the rest of the server; absent, nothing is notified. */
export interface Notifications {
  /** Admin › Notifications and members' own channels. */
  notificationsRepo?: NotificationsRepo
  notifier?: NotifierGateway
  notificationQueue?: NotificationQueue
}
