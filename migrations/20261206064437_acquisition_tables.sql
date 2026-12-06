CREATE TABLE `music_source_availability` (
	`id` text PRIMARY KEY NOT NULL,
	`music_source_id` text NOT NULL,
	`track_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`provider_code` text,
	`provider_details_json` text DEFAULT '{}' NOT NULL,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`music_source_id`) REFERENCES `music_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `music_tracks`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "music_source_availability_status_check" CHECK("music_source_availability"."status" IN ('available', 'unavailable', 'unknown')),
	CONSTRAINT "music_source_availability_reason_check" CHECK("music_source_availability"."reason" IS NULL OR "music_source_availability"."reason" IN ('membership_required', 'purchase_required', 'trial_only', 'region_restricted', 'removed_or_unlicensed', 'authentication_required', 'risk_control', 'rate_limited', 'provider_unavailable', 'provider_error', 'malformed_response'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_source_availability_source_track_idx` ON `music_source_availability` (`music_source_id`,`track_id`);--> statement-breakpoint
CREATE INDEX `music_source_availability_track_idx` ON `music_source_availability` (`track_id`);--> statement-breakpoint
CREATE TABLE `release_searches` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`query_signature` text NOT NULL,
	`items_json` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `release_searches_user_expires_live_idx` ON `release_searches` (`user_id`,`expires_at`) WHERE "release_searches"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `release_searches_expires_idx` ON `release_searches` (`expires_at`);--> statement-breakpoint
DROP TABLE `indexer_preferences`;--> statement-breakpoint
DROP TABLE `music_download_keys`;--> statement-breakpoint
DROP TABLE `music_track_availability`;--> statement-breakpoint
DROP TABLE `torrent_query_snapshots`;--> statement-breakpoint
DROP TABLE `release_candidate_snapshots`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_downloaders` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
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
INSERT INTO `__new_downloaders`("id", "description", "kind", "endpoint", "credentials_json", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at") SELECT "id", "description", "kind", "endpoint", "credentials_json", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at" FROM `downloaders`;--> statement-breakpoint
DROP TABLE `downloaders`;--> statement-breakpoint
ALTER TABLE `__new_downloaders` RENAME TO `downloaders`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `downloaders_hosted_kind_live_idx` ON `downloaders` (`kind`) WHERE "downloaders"."kind" = 'airkino_cloud' AND "downloaders"."deleted_at" IS NULL;--> statement-breakpoint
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
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`downloader_node_id`) REFERENCES `downloader_nodes`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "downloads_status_check" CHECK("__new_downloads"."status" IN ('queued', 'submitting', 'submissionUnknown', 'submitted', 'running', 'pausing', 'paused', 'resuming', 'completed', 'failed', 'canceled')),
	CONSTRAINT "downloads_resource_kind_check" CHECK("__new_downloads"."resource_kind" IN ('release', 'music_track')),
	CONSTRAINT "downloads_stage_check" CHECK("__new_downloads"."stage" IS NULL OR "__new_downloads"."stage" IN ('downloading', 'uploading'))
);
--> statement-breakpoint
INSERT INTO `__new_downloads`("id", "user_id", "idempotency_key", "request_hash", "resource_ref", "resource_kind", "resource_key", "downloader_id", "storage_id", "info_hash", "spec_json", "status", "stage", "downloaded_bytes", "storage_uploaded_bytes", "total_bytes", "download_bps", "storage_upload_bps", "result_object_id", "result_name", "result_target_folder", "error", "suspension_created_at", "cancellation_created_at", "downloader_node_id", "queue_reason", "is_auto_routed", "completed_at", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "idempotency_key", "request_hash", "resource_ref", "resource_kind", "resource_key", "downloader_id", "storage_id", "info_hash", "spec_json", "status", "stage", "downloaded_bytes", "storage_uploaded_bytes", "total_bytes", "download_bps", "storage_upload_bps", "result_object_id", "result_name", "result_target_folder", "error", "suspension_created_at", "cancellation_created_at", "downloader_node_id", "queue_reason", "is_auto_routed", "completed_at", "created_at", "updated_at", "deleted_at" FROM `downloads`;--> statement-breakpoint
DROP TABLE `downloads`;--> statement-breakpoint
ALTER TABLE `__new_downloads` RENAME TO `downloads`;--> statement-breakpoint
CREATE UNIQUE INDEX `downloads_user_idempotency_live_idx` ON `downloads` (`user_id`,`idempotency_key`) WHERE "downloads"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `downloads_user_created_idx` ON `downloads` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `downloads_status_updated_idx` ON `downloads` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `downloads_downloader_node_idx` ON `downloads` (`downloader_node_id`) WHERE "downloads"."downloader_node_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_indexer_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`indexer_id` text NOT NULL,
	`kind` text NOT NULL,
	`checked_at` integer NOT NULL,
	`is_ok` integer NOT NULL,
	`latency_ms` integer NOT NULL,
	`result_count` integer,
	`message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "indexer_checks_kind_check" CHECK("__new_indexer_checks"."kind" IN ('probe', 'search'))
);
--> statement-breakpoint
INSERT INTO `__new_indexer_checks`("id", "indexer_id", "kind", "checked_at", "is_ok", "latency_ms", "result_count", "message", "created_at", "updated_at", "deleted_at") SELECT "id", "indexer_id", "kind", "checked_at", "is_ok", "latency_ms", "result_count", "message", "created_at", "updated_at", "deleted_at" FROM `indexer_checks`;--> statement-breakpoint
DROP TABLE `indexer_checks`;--> statement-breakpoint
ALTER TABLE `__new_indexer_checks` RENAME TO `indexer_checks`;--> statement-breakpoint
CREATE INDEX `indexer_checks_indexer_checked_idx` ON `indexer_checks` (`indexer_id`,`checked_at`);--> statement-breakpoint
CREATE INDEX `indexer_checks_checked_idx` ON `indexer_checks` (`checked_at`);--> statement-breakpoint
CREATE TABLE `__new_indexers` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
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
INSERT INTO `__new_indexers`("id", "description", "kind", "endpoint", "credentials_json", "options_json", "is_enabled", "priority", "media_kinds_json", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "created_at", "updated_at", "deleted_at") SELECT "id", "description", "kind", "endpoint", "credentials_json", "options_json", "is_enabled", "priority", "media_kinds_json", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "created_at", "updated_at", "deleted_at" FROM `indexers`;--> statement-breakpoint
DROP TABLE `indexers`;--> statement-breakpoint
ALTER TABLE `__new_indexers` RENAME TO `indexers`;--> statement-breakpoint
ALTER TABLE `hosted_download_usage` ADD `created_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hosted_download_usage` ADD `deleted_at` integer;