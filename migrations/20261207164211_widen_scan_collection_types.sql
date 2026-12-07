PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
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
	`guess_creator` text,
	`guess_year` integer,
	`guess_season` integer,
	`guess_episode` integer,
	`is_guessed` integer DEFAULT false NOT NULL,
	`media_json` text,
	`match_kind` text,
	`match_tmdb_id` integer,
	`match_key` text,
	`match_season` integer,
	`match_episode` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`scan_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "storage_unidentified_files_status_check" CHECK("__new_storage_unidentified_files"."status" IN ('unidentified', 'matched', 'skipped')),
	CONSTRAINT "storage_unidentified_files_reason_check" CHECK("__new_storage_unidentified_files"."reason" IN ('no_match', 'failed')),
	CONSTRAINT "storage_unidentified_files_collection_type_check" CHECK("__new_storage_unidentified_files"."collection_type" IN ('movies', 'tvshows', 'music', 'books')),
	CONSTRAINT "storage_unidentified_files_match_kind_check" CHECK("__new_storage_unidentified_files"."match_kind" IS NULL OR "__new_storage_unidentified_files"."match_kind" IN ('movie', 'tv', 'album', 'book'))
);
--> statement-breakpoint
INSERT INTO `__new_storage_unidentified_files`("id", "scan_id", "storage_id", "object_key", "path", "name", "size_bytes", "collection_type", "status", "reason", "error", "guess_title", "guess_creator", "guess_year", "guess_season", "guess_episode", "is_guessed", "media_json", "match_kind", "match_tmdb_id", "match_key", "match_season", "match_episode", "created_at", "updated_at", "deleted_at") SELECT "id", "scan_id", "storage_id", "object_key", "path", "name", "size_bytes", "collection_type", "status", "reason", "error", "guess_title", "guess_creator", "guess_year", "guess_season", "guess_episode", "is_guessed", "media_json", "match_kind", "match_tmdb_id", "match_key", "match_season", "match_episode", "created_at", "updated_at", "deleted_at" FROM `storage_unidentified_files`;--> statement-breakpoint
DROP TABLE `storage_unidentified_files`;--> statement-breakpoint
ALTER TABLE `__new_storage_unidentified_files` RENAME TO `storage_unidentified_files`;--> statement-breakpoint
PRAGMA defer_foreign_keys=OFF;--> statement-breakpoint
CREATE UNIQUE INDEX `storage_unidentified_files_object_live_idx` ON `storage_unidentified_files` (`storage_id`,`object_key`) WHERE "storage_unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_unidentified_files_status_live_idx` ON `storage_unidentified_files` (`status`,`created_at`) WHERE "storage_unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_unidentified_files_scan_idx` ON `storage_unidentified_files` (`scan_id`);