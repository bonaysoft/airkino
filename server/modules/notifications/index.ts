// The notifications module: the channels messages go out on, the event × channel matrix and
// the deliveries on their way (ADR 0024). What happened elsewhere reaches it through `notify`.

export { HEALTH_FAILURE_THRESHOLD, type NotificationPayload, STORAGE_NEARLY_FULL_RATIO } from './domain/notifications'
export { notificationRoutes } from './http/notifications'
export type { Notifications } from './ports'
export { purgeInbox } from './usecases/inbox'
export {
  countedNotificationChannels,
  deliverDueNotifications,
  deliverNotification,
  type NotificationDeliveryMessage,
  notify,
} from './usecases/notifications'
