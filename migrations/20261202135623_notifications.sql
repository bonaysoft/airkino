CREATE TABLE `notification_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`config` text NOT NULL,
	`secrets_encrypted` text,
	`secret_hints` text NOT NULL,
	`language` text NOT NULL,
	`events` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_sent_at` integer,
	`last_error` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_channels_kind_check" CHECK("notification_channels"."kind" IN ('telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook')),
	CONSTRAINT "notification_channels_language_check" CHECK("notification_channels"."language" IN ('zh', 'en'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_channels_user_idx` ON `notification_channels` (`user_id`);--> statement-breakpoint
CREATE TABLE `notification_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`channel_id` text NOT NULL,
	`event` text NOT NULL,
	`group_key` text,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`deliver_after` integer NOT NULL,
	`created_at` integer NOT NULL,
	`sent_at` integer,
	`error` text,
	FOREIGN KEY (`channel_id`) REFERENCES `notification_channels`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_deliveries_status_check" CHECK("notification_deliveries"."status" IN ('pending', 'sending', 'sent', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `notification_deliveries_group_idx` ON `notification_deliveries` (`channel_id`,`group_key`,`status`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_due_idx` ON `notification_deliveries` (`status`,`deliver_after`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_sent_idx` ON `notification_deliveries` (`channel_id`,`sent_at`);--> statement-breakpoint
CREATE TABLE `notification_health` (
	`subject` text PRIMARY KEY NOT NULL,
	`failures` integer NOT NULL,
	`alerted` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notification_routes` (
	`event` text NOT NULL,
	`target` text NOT NULL,
	`enabled` integer NOT NULL,
	PRIMARY KEY(`event`, `target`)
);
