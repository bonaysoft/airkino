ALTER TABLE `hosted_download_usage` RENAME TO `hosted_download_usages`;--> statement-breakpoint
ALTER TABLE `music_source_availability` RENAME TO `music_source_availabilities`;--> statement-breakpoint
ALTER TABLE `notification_deliveries` RENAME TO `notification_channel_deliveries`;--> statement-breakpoint
ALTER TABLE `unidentified_files` RENAME TO `storage_unidentified_files`;--> statement-breakpoint
ALTER TABLE `downloaders` RENAME COLUMN "credentials_json" TO "credentials_encrypted";--> statement-breakpoint
ALTER TABLE `indexers` RENAME COLUMN "credentials_json" TO "credentials_encrypted";--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_music_source_availabilities` (
	`id` text PRIMARY KEY NOT NULL,
	`music_source_id` text NOT NULL,
	`item_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`provider_code` text,
	`provider_details_json` text DEFAULT '{}' NOT NULL,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`music_source_id`) REFERENCES `music_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "music_source_availabilities_status_check" CHECK("__new_music_source_availabilities"."status" IN ('available', 'unavailable', 'unknown')),
	CONSTRAINT "music_source_availabilities_reason_check" CHECK("__new_music_source_availabilities"."reason" IS NULL OR "__new_music_source_availabilities"."reason" IN ('membership_required', 'purchase_required', 'trial_only', 'region_restricted', 'removed_or_unlicensed', 'authentication_required', 'risk_control', 'rate_limited', 'provider_unavailable', 'provider_error', 'malformed_response'))
);
--> statement-breakpoint
INSERT INTO `__new_music_source_availabilities`("id", "music_source_id", "item_id", "status", "reason", "provider_code", "provider_details_json", "checked_at", "created_at", "updated_at", "deleted_at") SELECT "id", "music_source_id", "item_id", "status", "reason", "provider_code", "provider_details_json", "checked_at", "created_at", "updated_at", "deleted_at" FROM `music_source_availabilities`;--> statement-breakpoint
DROP TABLE `music_source_availabilities`;--> statement-breakpoint
ALTER TABLE `__new_music_source_availabilities` RENAME TO `music_source_availabilities`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `music_source_availabilities_source_item_live_idx` ON `music_source_availabilities` (`music_source_id`,`item_id`) WHERE "music_source_availabilities"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `music_source_availabilities_item_idx` ON `music_source_availabilities` (`item_id`);--> statement-breakpoint
CREATE TABLE `__new_notification_channel_deliveries` (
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
	CONSTRAINT "notification_channel_deliveries_status_check" CHECK("__new_notification_channel_deliveries"."status" IN ('pending', 'sending', 'sent', 'failed')),
	CONSTRAINT "notification_channel_deliveries_event_check" CHECK("__new_notification_channel_deliveries"."event" IN ('request-pending', 'request-approved', 'request-completed', 'request-rejected', 'new-episode', 'new-book', 'new-works', 'list-sync-finished', 'connector-expired', 'fulfilment-failed', 'download-failed', 'health', 'storage-scan-finished', 'metadata-refresh-finished', 'background-task-failed'))
);
--> statement-breakpoint
INSERT INTO `__new_notification_channel_deliveries`("id", "channel_id", "event", "group_key", "payload", "status", "attempts", "deliver_after", "sent_at", "error", "created_at", "updated_at", "deleted_at") SELECT "id", "channel_id", "event", "group_key", "payload", "status", "attempts", "deliver_after", "sent_at", "error", "created_at", "updated_at", "deleted_at" FROM `notification_channel_deliveries`;--> statement-breakpoint
DROP TABLE `notification_channel_deliveries`;--> statement-breakpoint
ALTER TABLE `__new_notification_channel_deliveries` RENAME TO `notification_channel_deliveries`;--> statement-breakpoint
CREATE INDEX `notification_channel_deliveries_group_idx` ON `notification_channel_deliveries` (`channel_id`,`group_key`,`status`);--> statement-breakpoint
CREATE INDEX `notification_channel_deliveries_due_idx` ON `notification_channel_deliveries` (`status`,`deliver_after`);--> statement-breakpoint
CREATE INDEX `notification_channel_deliveries_sent_idx` ON `notification_channel_deliveries` (`status`,`sent_at`);--> statement-breakpoint
CREATE TABLE `__new_storage_unidentified_files` (
	`id` text PRIMARY KEY NOT NULL,
	`scan_id` text NOT NULL,
	`storage_id` text NOT NULL,
	`object_key` text NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`collection_type` text NOT NULL,
	`status` text NOT NULL,
	`reason` text NOT NULL,
	`error` text,
	`guess_title` text NOT NULL,
	`guess_year` integer,
	`guess_season` integer,
	`guess_episode` integer,
	`is_guessed` integer DEFAULT false NOT NULL,
	`media_json` text,
	`match_kind` text,
	`match_tmdb_id` integer,
	`match_season` integer,
	`match_episode` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`scan_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "storage_unidentified_files_status_check" CHECK("__new_storage_unidentified_files"."status" IN ('unidentified', 'matched', 'skipped')),
	CONSTRAINT "storage_unidentified_files_reason_check" CHECK("__new_storage_unidentified_files"."reason" IN ('no_match', 'failed')),
	CONSTRAINT "storage_unidentified_files_collection_type_check" CHECK("__new_storage_unidentified_files"."collection_type" IN ('movies', 'tvshows')),
	CONSTRAINT "storage_unidentified_files_match_kind_check" CHECK("__new_storage_unidentified_files"."match_kind" IS NULL OR "__new_storage_unidentified_files"."match_kind" IN ('movie', 'tv'))
);
--> statement-breakpoint
INSERT INTO `__new_storage_unidentified_files`("id", "scan_id", "storage_id", "object_key", "path", "name", "size_bytes", "collection_type", "status", "reason", "error", "guess_title", "guess_year", "guess_season", "guess_episode", "is_guessed", "media_json", "match_kind", "match_tmdb_id", "match_season", "match_episode", "created_at", "updated_at", "deleted_at") SELECT "id", "scan_id", "storage_id", "object_key", "path", "name", "size_bytes", "collection_type", "status", "reason", "error", "guess_title", "guess_year", "guess_season", "guess_episode", "is_guessed", "media_json", "match_kind", "match_tmdb_id", "match_season", "match_episode", "created_at", "updated_at", "deleted_at" FROM `storage_unidentified_files`;--> statement-breakpoint
DROP TABLE `storage_unidentified_files`;--> statement-breakpoint
ALTER TABLE `__new_storage_unidentified_files` RENAME TO `storage_unidentified_files`;--> statement-breakpoint
CREATE UNIQUE INDEX `storage_unidentified_files_object_live_idx` ON `storage_unidentified_files` (`storage_id`,`object_key`) WHERE "storage_unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_unidentified_files_status_live_idx` ON `storage_unidentified_files` (`status`,`created_at`) WHERE "storage_unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_unidentified_files_scan_idx` ON `storage_unidentified_files` (`scan_id`);--> statement-breakpoint
DROP INDEX `connectors_enabled_live_idx`;