CREATE TABLE `music_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`external_account_id` text NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`avatar_url` text,
	`credentials_encrypted` text NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "music_sources_status_check" CHECK("music_sources"."status" IN ('connected', 'reauth_required', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_sources_platform_live_idx` ON `music_sources` (`platform`) WHERE "music_sources"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `connector_login_attempts` ADD `purpose` text DEFAULT 'connector' NOT NULL;--> statement-breakpoint
ALTER TABLE `music_download_keys` ADD `music_source_id` text REFERENCES music_sources(id);--> statement-breakpoint
ALTER TABLE `music_track_availability` ADD `music_source_id` text REFERENCES music_sources(id);