CREATE TABLE `site_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text,
	`value_encrypted` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "site_settings_key_check" CHECK("site_settings"."key" IN ('instance_secret', 'site_origin', 'mail_from', 'trakt_app', 'music_auto_tagging', 'stremio_live_stream_limit', 'downloader_order', 'pause_limit_minutes', 'metadata_busy_until', 'fulfilment_rules', 'metadata_preferences', 'subtitle_preferences', 'subtitle_translation_key', 'notification_routes', 'cloud_registration', 'cloud_registration_key')),
	CONSTRAINT "site_settings_value_check" CHECK(("site_settings"."value" IS NULL) <> ("site_settings"."value_encrypted" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_settings_key_check" CHECK("user_settings"."key" IN ('interface_language', 'metadata_language', 'default_player', 'request_policy'))
);
--> statement-breakpoint
ALTER TABLE `app_passwords` ADD `kind` text DEFAULT 'jellyfin' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `app_passwords_user_stremio_live_idx` ON `app_passwords` (`user_id`) WHERE "app_passwords"."kind" = 'stremio' AND "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `interface_language`;