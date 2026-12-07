PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_inbox_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`event` text NOT NULL,
	`payload` text NOT NULL,
	`link` text,
	`group_key` text,
	`read_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "inbox_messages_event_check" CHECK("__new_inbox_messages"."event" IN ('request-pending', 'request-approved', 'request-completed', 'request-rejected', 'new-episode', 'new-book', 'new-works', 'list-sync-finished', 'connector-expired', 'fulfilment-failed', 'download-failed', 'health', 'storage-scan-finished', 'metadata-refresh-finished', 'background-task-failed'))
);
--> statement-breakpoint
INSERT INTO `__new_inbox_messages`("id", "user_id", "event", "payload", "link", "group_key", "read_at", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "event", "payload", "link", "group_key", "read_at", "created_at", "updated_at", "deleted_at" FROM `inbox_messages`;--> statement-breakpoint
DROP TABLE `inbox_messages`;--> statement-breakpoint
ALTER TABLE `__new_inbox_messages` RENAME TO `inbox_messages`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `inbox_messages_user_idx` ON `inbox_messages` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `inbox_messages_unread_idx` ON `inbox_messages` (`user_id`,`read_at`,`group_key`);--> statement-breakpoint
CREATE INDEX `inbox_messages_created_idx` ON `inbox_messages` (`created_at`);--> statement-breakpoint
CREATE TABLE `__new_notification_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`event` text NOT NULL,
	`group_key` text,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`deliver_after` integer NOT NULL,
	`sent_at` integer,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`channel_id`) REFERENCES `notification_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_deliveries_status_check" CHECK("__new_notification_deliveries"."status" IN ('pending', 'sending', 'sent', 'failed')),
	CONSTRAINT "notification_deliveries_event_check" CHECK("__new_notification_deliveries"."event" IN ('request-pending', 'request-approved', 'request-completed', 'request-rejected', 'new-episode', 'new-book', 'new-works', 'list-sync-finished', 'connector-expired', 'fulfilment-failed', 'download-failed', 'health', 'storage-scan-finished', 'metadata-refresh-finished', 'background-task-failed'))
);
--> statement-breakpoint
INSERT INTO `__new_notification_deliveries`("id", "channel_id", "event", "group_key", "payload", "status", "attempts", "deliver_after", "sent_at", "error", "created_at", "updated_at", "deleted_at") SELECT "id", "channel_id", "event", "group_key", "payload", "status", "attempts", "deliver_after", "sent_at", "error", "created_at", "updated_at", "deleted_at" FROM `notification_deliveries`;--> statement-breakpoint
DROP TABLE `notification_deliveries`;--> statement-breakpoint
ALTER TABLE `__new_notification_deliveries` RENAME TO `notification_deliveries`;--> statement-breakpoint
CREATE INDEX `notification_deliveries_group_idx` ON `notification_deliveries` (`channel_id`,`group_key`,`status`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_due_idx` ON `notification_deliveries` (`status`,`deliver_after`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_sent_idx` ON `notification_deliveries` (`status`,`sent_at`);