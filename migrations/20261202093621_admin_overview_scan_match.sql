CREATE TABLE `storage_scan_files` (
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
	FOREIGN KEY (`scan_id`) REFERENCES `storage_scans`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "storage_scan_files_status_check" CHECK("storage_scan_files"."status" IN ('unidentified', 'matched', 'skipped')),
	CONSTRAINT "storage_scan_files_reason_check" CHECK("storage_scan_files"."reason" IN ('no_match', 'failed')),
	CONSTRAINT "storage_scan_files_collection_type_check" CHECK("storage_scan_files"."collection_type" IN ('movies', 'tvshows')),
	CONSTRAINT "storage_scan_files_match_kind_check" CHECK("storage_scan_files"."match_kind" IS NULL OR "storage_scan_files"."match_kind" IN ('movie', 'tv'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `storage_scan_files_object_idx` ON `storage_scan_files` (`storage_id`,`object_key`);--> statement-breakpoint
CREATE INDEX `storage_scan_files_status_idx` ON `storage_scan_files` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `storage_scan_files_scan_idx` ON `storage_scan_files` (`scan_id`);--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_platform` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_last_seen_at` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `fulfilment_found` integer;--> statement-breakpoint
ALTER TABLE `requests` ADD `fulfilment_rejections_json` text;--> statement-breakpoint
ALTER TABLE `storage_scans` ADD `unidentified_count` integer DEFAULT 0 NOT NULL;