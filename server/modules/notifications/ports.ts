import type { PageWindow } from '@server/kernel/domain/page-window'
import type {
  MemberNotificationEvent,
  NotificationChannelConfig,
  NotificationChannelKind,
  NotificationEvent,
  NotificationLanguage,
} from '@shared/types/notifications'
import type { NotificationMessage, NotificationPayload } from './domain/notifications'

export interface NotificationChannelRecord {
  id: string
  userId: string | null
  kind: NotificationChannelKind
  label: string
  config: NotificationChannelConfig
  secretsEncrypted: string | null
  secretHints: NotificationChannelConfig
  language: NotificationLanguage
  events: MemberNotificationEvent[] | null
  createdAt: number
  updatedAt: number
  lastSentAt: number | null
  lastError: string | null
}

export type NotificationDeliveryStatus = 'pending' | 'sending' | 'sent' | 'failed'

export interface NotificationDeliveryRecord {
  id: string
  channelId: string
  event: NotificationEvent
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
  listChannels(): Promise<NotificationChannelRecord[]>
  getChannel(id: string): Promise<NotificationChannelRecord | null>
  getMemberChannel(userId: string): Promise<NotificationChannelRecord | null>
  saveChannel(record: NotificationChannelRecord): Promise<void>
  deleteChannel(id: string): Promise<void>
  recordChannelResult(id: string, result: { ok: boolean; error: string | null }, now: number): Promise<void>
  countSentSince(since: number): Promise<Record<string, number>>
  createDelivery(record: NotificationDeliveryRecord): Promise<boolean>
  findWaitingGroup(channelId: string, groupKey: string): Promise<NotificationDeliveryRecord | null>
  updateDeliveryPayload(id: string, payload: NotificationPayload): Promise<void>
  getDelivery(id: string): Promise<NotificationDeliveryRecord | null>
  claimDelivery(id: string): Promise<boolean>
  finishDelivery(
    id: string,
    patch: Pick<NotificationDeliveryRecord, 'status' | 'attempts' | 'error' | 'sentAt' | 'deliverAfter'>,
  ): Promise<void>
  listDueDeliveries(before: number, limit: number): Promise<NotificationDeliveryRecord[]>
}

export interface InboxMessageRecord {
  id: string
  userId: string
  event: NotificationEvent
  payload: NotificationPayload
  link: string | null
  groupKey: string | null
  readAt: number | null
  createdAt: number
}

export interface InboxRepo {
  add(record: InboxMessageRecord): Promise<boolean>
  findUnreadGroup(userId: string, groupKey: string, since: number): Promise<InboxMessageRecord | null>
  updatePayload(id: string, payload: NotificationPayload, now: number): Promise<void>
  list(userId: string, window: PageWindow): Promise<InboxMessageRecord[]>
  count(userId: string): Promise<number>
  countUnread(userId: string): Promise<number>
  markRead(userId: string, id: string, now: number): Promise<boolean>
  markAllRead(userId: string, now: number): Promise<void>
  purge(before: number, keep: number): Promise<void>
}

export interface NotifierGateway {
  send(
    channel: Pick<NotificationChannelRecord, 'kind' | 'config'>,
    message: NotificationMessage,
    envelope: { id: string; event: NotificationEvent | 'test'; payload: NotificationPayload; sentAt: number },
  ): Promise<void>
}

export interface NotificationQueue {
  enqueue(deliveryId: string, delaySeconds?: number): Promise<void>
}

export interface Notifications {
  notificationsRepo?: NotificationsRepo
  inboxRepo?: InboxRepo
  notifier?: NotifierGateway
  notificationQueue?: NotificationQueue
}
