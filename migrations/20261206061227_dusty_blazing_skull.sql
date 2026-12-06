CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text,
	`payload` text NOT NULL,
	`progress` text,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`run_after` integer NOT NULL,
	`lease_owner` text,
	`lease_expires_at` integer,
	`result` text,
	`error` text,
	`requested_by_user_id` text,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "jobs_kind_check" CHECK("jobs"."kind" IN ('background_task', 'connector_sync', 'import_list_sync', 'storage_scan')),
	CONSTRAINT "jobs_status_check" CHECK("jobs"."status" IN ('queued', 'running', 'succeeded', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_kind_key_unfinished_idx` ON `jobs` (`kind`,`dedupe_key`) WHERE "jobs"."status" IN ('queued', 'running') AND "jobs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `jobs_kind_key_created_idx` ON `jobs` (`kind`,`dedupe_key`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_kind_created_idx` ON `jobs` (`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_requester_idx` ON `jobs` (`requested_by_user_id`);--> statement-breakpoint
CREATE TABLE `leases` (
	`key` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `unidentified_files` (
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
	`guessed` integer DEFAULT false NOT NULL,
	`media_json` text,
	`match_kind` text,
	`match_tmdb_id` integer,
	`match_season` integer,
	`match_episode` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`scan_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "unidentified_files_status_check" CHECK("unidentified_files"."status" IN ('unidentified', 'matched', 'skipped')),
	CONSTRAINT "unidentified_files_reason_check" CHECK("unidentified_files"."reason" IN ('no_match', 'failed')),
	CONSTRAINT "unidentified_files_collection_type_check" CHECK("unidentified_files"."collection_type" IN ('movies', 'tvshows')),
	CONSTRAINT "unidentified_files_match_kind_check" CHECK("unidentified_files"."match_kind" IS NULL OR "unidentified_files"."match_kind" IN ('movie', 'tv'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unidentified_files_object_idx` ON `unidentified_files` (`storage_id`,`object_key`);--> statement-breakpoint
CREATE INDEX `unidentified_files_status_idx` ON `unidentified_files` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `unidentified_files_scan_idx` ON `unidentified_files` (`scan_id`);--> statement-breakpoint
DROP TABLE `background_tasks`;--> statement-breakpoint
DROP TABLE `connector_sync_jobs`;--> statement-breakpoint
DROP TABLE `dispatch_lanes`;--> statement-breakpoint
DROP TABLE `dpop_replays`;--> statement-breakpoint
DROP TABLE `storage_scan_files`;--> statement-breakpoint
DROP TABLE `storage_scans`;