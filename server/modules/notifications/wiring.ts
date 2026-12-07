// Builds the notifications module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads drizzle and the schema, which `index.ts` must not, because every use case
// that tells of something imports `index.ts`.
import type { createDb } from '@server/db/client'
import type { Mailer } from '@server/modules/identity'
import { createNotifier } from './gateways/notifiers'
import type { NotificationQueue, Notifications } from './ports'
import { createInboxRepo } from './repos/inbox'
import { createNotificationsRepo } from './repos/notifications'

export { createNotificationsRepo } from './repos/notifications'

/** Without a mailer, the email channel refuses to send. */
export function createNotifications(
  db: ReturnType<typeof createDb>,
  mailer: Mailer | undefined,
  notificationQueue: NotificationQueue,
): Notifications {
  return {
    notificationsRepo: createNotificationsRepo(db),
    inboxRepo: createInboxRepo(db),
    notifier: createNotifier(mailer),
    notificationQueue,
  }
}
