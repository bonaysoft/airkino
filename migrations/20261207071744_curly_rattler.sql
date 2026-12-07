-- Adjusted after generation (as 20261206191733 did): D1 keeps foreign keys on, so dropping `downloaders` in
-- the table swaps at the end cascades to `downloader_nodes` and `downloader_join_codes` and is refused while
-- `downloads` points at it, dropping `indexers` cascades to `indexer_checks` and clears `downloads.indexer_id`,
-- and dropping `downloads` cascades to `download_uploads`. Their rows are kept aside, `downloads` is emptied
-- before the swaps, and every row is put back once its parent is in place. A `for_user_id` whose member is
-- already gone is cleared first, as the new foreign key's SET NULL would have done.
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
DROP INDEX `connectors_enabled_live_idx`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
UPDATE `downloads` SET `for_user_id` = NULL WHERE `for_user_id` IS NOT NULL AND `for_user_id` NOT IN (SELECT `id` FROM `users`);--> statement-breakpoint
CREATE TABLE `__keep_downloads` AS SELECT * FROM `downloads`;--> statement-breakpoint
CREATE TABLE `__keep_downloader_nodes` AS SELECT * FROM `downloader_nodes`;--> statement-breakpoint
CREATE TABLE `__keep_downloader_join_codes` AS SELECT * FROM `downloader_join_codes`;--> statement-breakpoint
CREATE TABLE `__keep_indexer_checks` AS SELECT * FROM `indexer_checks`;--> statement-breakpoint
CREATE TABLE `__keep_download_uploads` AS SELECT * FROM `download_uploads`;--> statement-breakpoint
DELETE FROM `downloads`;--> statement-breakpoint
CREATE TABLE `__new_downloaders` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_encrypted` text NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`failed_check_count` integer DEFAULT 0 NOT NULL,
	`is_failure_alerted` integer DEFAULT false NOT NULL,
	`attachment_id` text,
	`attachment_status` text,
	`attachment_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "downloaders_kind_check" CHECK("__new_downloaders"."kind" IN ('airkino_agent', 'airkino_cloud')),
	CONSTRAINT "downloaders_health_status_check" CHECK("__new_downloaders"."health_status" IN ('unknown', 'online', 'offline')),
	CONSTRAINT "downloaders_attachment_status_check" CHECK("__new_downloaders"."attachment_status" IS NULL OR "__new_downloaders"."attachment_status" IN ('pending', 'joined', 'failed'))
);
--> statement-breakpoint
INSERT INTO `__new_downloaders`("id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at") SELECT "id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at" FROM `downloaders`;--> statement-breakpoint
DROP TABLE `downloaders`;--> statement-breakpoint
ALTER TABLE `__new_downloaders` RENAME TO `downloaders`;--> statement-breakpoint
CREATE UNIQUE INDEX `downloaders_hosted_kind_live_idx` ON `downloaders` (`kind`) WHERE "downloaders"."kind" = 'airkino_cloud' AND "downloaders"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `__new_indexers` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_encrypted` text NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`media_kinds_json` text DEFAULT '["video","music","book"]' NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`failed_check_count` integer DEFAULT 0 NOT NULL,
	`is_failure_alerted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "indexers_kind_check" CHECK("__new_indexers"."kind" IN ('prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease')),
	CONSTRAINT "indexers_health_status_check" CHECK("__new_indexers"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
INSERT INTO `__new_indexers`("id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "priority", "media_kinds_json", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "created_at", "updated_at", "deleted_at") SELECT "id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "priority", "media_kinds_json", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "created_at", "updated_at", "deleted_at" FROM `indexers`;--> statement-breakpoint
DROP TABLE `indexers`;--> statement-breakpoint
ALTER TABLE `__new_indexers` RENAME TO `indexers`;--> statement-breakpoint
INSERT INTO `downloader_nodes` SELECT * FROM `__keep_downloader_nodes`;--> statement-breakpoint
INSERT INTO `downloader_join_codes` SELECT * FROM `__keep_downloader_join_codes`;--> statement-breakpoint
INSERT INTO `indexer_checks` SELECT * FROM `__keep_indexer_checks`;--> statement-breakpoint
CREATE TABLE `__new_downloads` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_hash` text NOT NULL,
	`resource_ref` text NOT NULL,
	`resource_kind` text NOT NULL,
	`resource_key` text NOT NULL,
	`downloader_id` text NOT NULL,
	`storage_id` text,
	`info_hash` text,
	`spec_json` text NOT NULL,
	`status` text NOT NULL,
	`stage` text,
	`downloaded_bytes` integer DEFAULT 0 NOT NULL,
	`storage_uploaded_bytes` integer DEFAULT 0 NOT NULL,
	`total_bytes` integer,
	`download_bps` integer DEFAULT 0 NOT NULL,
	`storage_upload_bps` integer DEFAULT 0 NOT NULL,
	`result_object_id` text,
	`result_name` text,
	`result_target_folder` text,
	`error` text,
	`suspension_created_at` integer,
	`cancellation_created_at` integer,
	`downloader_node_id` text,
	`queue_reason` text,
	`is_auto_routed` integer DEFAULT false NOT NULL,
	`request_id` text,
	`for_user_id` text,
	`indexer_id` text,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`downloader_node_id`) REFERENCES `downloader_nodes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`request_id`) REFERENCES `requests`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`for_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "downloads_status_check" CHECK("__new_downloads"."status" IN ('queued', 'submitting', 'submissionUnknown', 'submitted', 'running', 'pausing', 'paused', 'resuming', 'completed', 'failed', 'canceled')),
	CONSTRAINT "downloads_resource_kind_check" CHECK("__new_downloads"."resource_kind" IN ('release', 'music_track')),
	CONSTRAINT "downloads_stage_check" CHECK("__new_downloads"."stage" IS NULL OR "__new_downloads"."stage" IN ('downloading', 'uploading')),
	CONSTRAINT "downloads_queue_reason_check" CHECK("__new_downloads"."queue_reason" IS NULL OR "__new_downloads"."queue_reason" IN ('account-limit', 'pool-full'))
);
--> statement-breakpoint
INSERT INTO `__new_downloads`("id", "user_id", "idempotency_key", "request_hash", "resource_ref", "resource_kind", "resource_key", "downloader_id", "storage_id", "info_hash", "spec_json", "status", "stage", "downloaded_bytes", "storage_uploaded_bytes", "total_bytes", "download_bps", "storage_upload_bps", "result_object_id", "result_name", "result_target_folder", "error", "suspension_created_at", "cancellation_created_at", "downloader_node_id", "queue_reason", "is_auto_routed", "request_id", "for_user_id", "indexer_id", "completed_at", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "idempotency_key", "request_hash", "resource_ref", "resource_kind", "resource_key", "downloader_id", "storage_id", "info_hash", "spec_json", "status", "stage", "downloaded_bytes", "storage_uploaded_bytes", "total_bytes", "download_bps", "storage_upload_bps", "result_object_id", "result_name", "result_target_folder", "error", "suspension_created_at", "cancellation_created_at", "downloader_node_id", "queue_reason", "is_auto_routed", "request_id", "for_user_id", "indexer_id", "completed_at", "created_at", "updated_at", "deleted_at" FROM `__keep_downloads`;--> statement-breakpoint
DROP TABLE `downloads`;--> statement-breakpoint
ALTER TABLE `__new_downloads` RENAME TO `downloads`;--> statement-breakpoint
INSERT INTO `download_uploads` SELECT * FROM `__keep_download_uploads`;--> statement-breakpoint
DROP TABLE `__keep_downloads`;--> statement-breakpoint
DROP TABLE `__keep_downloader_nodes`;--> statement-breakpoint
DROP TABLE `__keep_downloader_join_codes`;--> statement-breakpoint
DROP TABLE `__keep_indexer_checks`;--> statement-breakpoint
DROP TABLE `__keep_download_uploads`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `downloads_user_idempotency_live_idx` ON `downloads` (`user_id`,`idempotency_key`) WHERE "downloads"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `downloads_user_created_idx` ON `downloads` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `downloads_status_updated_idx` ON `downloads` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `downloads_downloader_node_idx` ON `downloads` (`downloader_node_id`) WHERE "downloads"."downloader_node_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `downloads_for_user_idx` ON `downloads` (`for_user_id`) WHERE "downloads"."for_user_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `downloads_request_created_idx` ON `downloads` (`request_id`,`created_at`) WHERE "downloads"."request_id" IS NOT NULL AND "downloads"."deleted_at" IS NULL;