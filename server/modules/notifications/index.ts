// The notifications module: the channels messages go out on, the event × channel matrix and
// the deliveries on their way (ADR 0024). What happened elsewhere reaches it through `notify`.
export {
  HEALTH_FAILURE_THRESHOLD,
  NEW_EPISODE_WINDOW_MS,
  type NotificationMessage,
  type NotificationPayload,
  STORAGE_NEARLY_FULL_RATIO,
} from './domain/notifications'
export { notificationRoutes } from './http/notifications'
export type {
  NotificationChannelRecord,
  NotificationDeliveryRecord,
  NotificationDeliveryStatus,
  NotificationQueue,
  Notifications,
  NotificationsRepo,
  NotifierGateway,
} from './ports'
export {
  countedNotificationChannels,
  createNotificationChannel,
  deleteMemberNotifications,
  deleteNotificationChannel,
  deliverDueNotifications,
  deliverNotification,
  getMemberNotifications,
  getNotificationRoutes,
  listNotificationChannels,
  NotificationConfigError,
  type NotificationDeliveryMessage,
  type NotificationDeps,
  type NotificationInput,
  notify,
  revealMemberWebhookSecret,
  revealNotificationWebhookSecret,
  setMemberNotifications,
  setNotificationRoute,
  testMemberNotifications,
  testNotificationChannel,
  updateNotificationChannel,
} from './usecases/notifications'
