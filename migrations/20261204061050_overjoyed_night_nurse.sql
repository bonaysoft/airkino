DROP TABLE `download_dispatch_records`;--> statement-breakpoint
DROP TABLE `subscription_download_records`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_media_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_key` text NOT NULL,
	`config_json` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_evaluated_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_media_subscriptions`("id", "user_id", "subject_type", "subject_key", "config_json", "enabled", "last_evaluated_at", "created_at", "updated_at") SELECT "id", "user_id", "subject_type", "subject_key", "config_json", "enabled", "last_evaluated_at", "created_at", "updated_at" FROM `media_subscriptions`;--> statement-breakpoint
DROP TABLE `media_subscriptions`;--> statement-breakpoint
ALTER TABLE `__new_media_subscriptions` RENAME TO `media_subscriptions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `media_subscriptions_user_subject_idx` ON `media_subscriptions` (`user_id`,`subject_type`,`subject_key`);--> statement-breakpoint
ALTER TABLE `requests` ADD `follow_scope` text;