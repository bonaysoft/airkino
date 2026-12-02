CREATE TABLE `member_metadata_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`language` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "member_metadata_preferences_language_check" CHECK("member_metadata_preferences"."language" IN ('zh-CN', 'en-US', 'original'))
);
--> statement-breakpoint
CREATE TABLE `metadata_addons` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`api_key` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "metadata_addons_id_check" CHECK("metadata_addons"."id" IN ('omdb', 'fanart', 'bangumi'))
);
--> statement-breakpoint
CREATE TABLE `metadata_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`language` text,
	`localized_artwork` integer DEFAULT true NOT NULL,
	`refresh_interval` text DEFAULT 'weekly' NOT NULL,
	`refresh_requested_at` text,
	`last_refreshed_at` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "metadata_preferences_language_check" CHECK("metadata_preferences"."language" IN ('zh-CN', 'en-US', 'original')),
	CONSTRAINT "metadata_preferences_refresh_interval_check" CHECK("metadata_preferences"."refresh_interval" IN ('daily', 'weekly', 'monthly'))
);
--> statement-breakpoint
CREATE TABLE `series_airing_status` (
	`tmdb_id` integer PRIMARY KEY NOT NULL,
	`airing` integer NOT NULL,
	`checked_at` text NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_media_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "media_sources_kind_check" CHECK("__new_media_sources"."kind" IN ('tmdb', 'musicbrainz', 'openlibrary')),
	CONSTRAINT "media_sources_health_status_check" CHECK("__new_media_sources"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
INSERT INTO `__new_media_sources`("id", "description", "kind", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at") SELECT "id", "description", "kind", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at" FROM `media_sources`;--> statement-breakpoint
DROP TABLE `media_sources`;--> statement-breakpoint
ALTER TABLE `__new_media_sources` RENAME TO `media_sources`;--> statement-breakpoint
PRAGMA foreign_keys=ON;