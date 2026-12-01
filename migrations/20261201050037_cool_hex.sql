CREATE TABLE `media_files` (
	`id` text PRIMARY KEY NOT NULL,
	`tmdb_id` integer NOT NULL,
	`imdb_id` text,
	`media_type` text NOT NULL,
	`season_number` integer,
	`episode_number` integer,
	`storage_id` text NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`quality_json` text NOT NULL,
	`info_hash` text,
	`file_idx` integer,
	`download_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`download_id`) REFERENCES `downloads`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "media_files_media_type_check" CHECK("media_files"."media_type" IN ('movie', 'series'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_files_storage_object_live_idx` ON `media_files` (`storage_id`,`object_key`) WHERE "media_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `media_files_tmdb_live_idx` ON `media_files` (`media_type`,`tmdb_id`,`season_number`,`episode_number`) WHERE "media_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `media_files_imdb_live_idx` ON `media_files` (`imdb_id`,`season_number`,`episode_number`) WHERE "media_files"."imdb_id" IS NOT NULL AND "media_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `media_files_created_live_idx` ON `media_files` (`created_at`) WHERE "media_files"."deleted_at" IS NULL;