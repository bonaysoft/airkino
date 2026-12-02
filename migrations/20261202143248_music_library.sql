CREATE TABLE `music_library_albums` (
	`id` text PRIMARY KEY NOT NULL,
	`album_key` text NOT NULL,
	`title` text NOT NULL,
	`artist` text,
	`artist_key` text,
	`release_year` text,
	`cover_url` text,
	`genres_json` text DEFAULT '[]' NOT NULL,
	`tracks_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_library_albums_album_key_idx` ON `music_library_albums` (`album_key`);--> statement-breakpoint
CREATE INDEX `music_library_albums_artist_key_idx` ON `music_library_albums` (`artist_key`);--> statement-breakpoint
CREATE TABLE `music_library_files` (
	`id` text PRIMARY KEY NOT NULL,
	`album_id` text NOT NULL,
	`disc_number` integer DEFAULT 1 NOT NULL,
	`track_number` integer,
	`title` text NOT NULL,
	`recording_key` text,
	`duration_ms` integer,
	`format` text NOT NULL,
	`bit_depth` integer,
	`sample_rate_hz` integer,
	`storage_id` text NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`download_id` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`album_id`) REFERENCES `music_library_albums`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`download_id`) REFERENCES `downloads`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_library_files_storage_object_live_idx` ON `music_library_files` (`storage_id`,`object_key`) WHERE "music_library_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `music_library_files_album_idx` ON `music_library_files` (`album_id`,`disc_number`,`track_number`);