CREATE TABLE `inbox_messages` (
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
	CONSTRAINT "inbox_messages_event_check" CHECK("inbox_messages"."event" IN ('request-pending', 'request-completed', 'request-rejected', 'new-episode', 'new-book', 'new-works', 'fulfilment-failed', 'download-failed', 'health', 'scan-unidentified'))
);
--> statement-breakpoint
CREATE INDEX `inbox_messages_user_idx` ON `inbox_messages` (`user_id`,`id`);--> statement-breakpoint
CREATE INDEX `inbox_messages_unread_idx` ON `inbox_messages` (`user_id`,`read_at`,`group_key`);--> statement-breakpoint
CREATE INDEX `inbox_messages_created_idx` ON `inbox_messages` (`created_at`);