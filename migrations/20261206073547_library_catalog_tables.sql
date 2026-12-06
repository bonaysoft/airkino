CREATE TABLE `book_annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`file_id` text NOT NULL,
	`location` text NOT NULL,
	`quote` text NOT NULL,
	`color` text NOT NULL,
	`note` text,
	`chapter` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "book_annotations_color_check" CHECK("book_annotations"."color" IN ('yellow', 'green', 'blue', 'pink', 'purple'))
);
--> statement-breakpoint
CREATE INDEX `book_annotations_user_file_live_idx` ON `book_annotations` (`user_id`,`file_id`) WHERE "book_annotations"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `fetched_subtitles` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`language` text NOT NULL,
	`is_bilingual` integer DEFAULT false NOT NULL,
	`origin` text NOT NULL,
	`source_ref` text,
	`release_name` text,
	`format` text NOT NULL,
	`content` text NOT NULL,
	`sync_scale` real,
	`sync_offset_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "fetched_subtitles_language_check" CHECK("fetched_subtitles"."language" IN ('zh-Hans', 'zh-Hant', 'en')),
	CONSTRAINT "fetched_subtitles_origin_check" CHECK("fetched_subtitles"."origin" IN ('assrt', 'opensubtitles', 'machine')),
	CONSTRAINT "fetched_subtitles_format_check" CHECK("fetched_subtitles"."format" IN ('srt', 'vtt', 'ass', 'ssa'))
);
--> statement-breakpoint
CREATE INDEX `fetched_subtitles_file_idx` ON `fetched_subtitles` (`file_id`);--> statement-breakpoint
CREATE INDEX `fetched_subtitles_origin_created_idx` ON `fetched_subtitles` (`origin`,`created_at`);--> statement-breakpoint
CREATE TABLE `jf_custom_list_items` (
	`id` text PRIMARY KEY NOT NULL,
	`list_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`list_id`) REFERENCES `jf_custom_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_custom_list_items_list` ON `jf_custom_list_items` (`list_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_custom_list_items_item` ON `jf_custom_list_items` (`item_id`);--> statement-breakpoint
CREATE TABLE `jf_custom_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`owner_user_id` text,
	`name` text NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`tmdb_collection_id` integer,
	`details` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "ck_jf_custom_lists_kind" CHECK("jf_custom_lists"."kind" in ('Playlist', 'BoxSet')),
	CONSTRAINT "ck_jf_custom_lists_source" CHECK("jf_custom_lists"."source" in ('manual', 'tmdb', 'smart'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_custom_lists_tmdb_collection` ON `jf_custom_lists` (`tmdb_collection_id`) WHERE "jf_custom_lists"."deleted_at" is null;--> statement-breakpoint
CREATE TABLE `jf_libraries` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`collection_type` text NOT NULL,
	`storage_id` text,
	`root_folder_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "ck_jf_libraries_collection_type" CHECK("jf_libraries"."collection_type" in ('movies', 'tvshows', 'music', 'books'))
);
--> statement-breakpoint
CREATE TABLE `jf_media_files` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`storage_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`remote_path` text NOT NULL,
	`file_name` text NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`container` text NOT NULL,
	`media_info` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_files_storage_remote` ON `jf_media_files` (`storage_id`,`remote_id`) WHERE "jf_media_files"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `idx_jf_media_files_item` ON `jf_media_files` (`item_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_files_path` ON `jf_media_files` (`storage_id`,`remote_path`);--> statement-breakpoint
CREATE TABLE `jf_media_item_external_ids` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_item_external_ids_provider_external` ON `jf_media_item_external_ids` (`provider`,`external_id`) WHERE "jf_media_item_external_ids"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `idx_jf_media_item_external_ids_item` ON `jf_media_item_external_ids` (`item_id`);--> statement-breakpoint
CREATE TABLE `jf_media_items` (
	`id` text PRIMARY KEY NOT NULL,
	`library_id` text,
	`parent_id` text,
	`root_id` text,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`sort_title` text NOT NULL,
	`year` integer,
	`premiere_date` text,
	`status` text,
	`community_rating` real,
	`runtime_ticks` integer,
	`index_number` integer,
	`parent_index_number` integer,
	`tmdb_collection_id` integer,
	`details` text NOT NULL,
	`added_at` integer,
	`refreshed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`library_id`) REFERENCES `jf_libraries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`root_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ck_jf_media_items_type" CHECK("jf_media_items"."type" in ('Movie', 'Series', 'Season', 'Episode', 'MusicArtist', 'MusicAlbum', 'Audio', 'Person', 'Book', 'AudioBook')),
	CONSTRAINT "ck_jf_media_items_status" CHECK("jf_media_items"."status" is null or "jf_media_items"."status" in ('Continuing', 'Ended', 'Unreleased'))
);
--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_library_type` ON `jf_media_items` (`library_id`,`type`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_items_parent_number` ON `jf_media_items` (`parent_id`,`index_number`) WHERE "jf_media_items"."deleted_at" is null and "jf_media_items"."index_number" is not null and "jf_media_items"."type" <> 'Audio';--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_items_album_track` ON `jf_media_items` (`parent_id`,`parent_index_number`,`index_number`) WHERE "jf_media_items"."deleted_at" is null and "jf_media_items"."index_number" is not null and "jf_media_items"."parent_index_number" is not null and "jf_media_items"."type" = 'Audio';--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_parent` ON `jf_media_items` (`parent_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_root` ON `jf_media_items` (`root_id`,`type`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_tmdb_collection` ON `jf_media_items` (`tmdb_collection_id`);--> statement-breakpoint
CREATE TABLE `jf_media_subtitles` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text,
	`file_id` text,
	`storage_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`remote_path` text NOT NULL,
	`file_name` text NOT NULL,
	`language` text DEFAULT 'und' NOT NULL,
	`display_title` text NOT NULL,
	`codec` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`is_forced` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_subtitles_storage_remote` ON `jf_media_subtitles` (`storage_id`,`remote_id`) WHERE "jf_media_subtitles"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `idx_jf_media_subtitles_file` ON `jf_media_subtitles` (`file_id`);--> statement-breakpoint
CREATE TABLE `jf_playback_history` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`item_title` text NOT NULL,
	`item_type` text NOT NULL,
	`client` text,
	`device_name` text,
	`played_seconds` integer DEFAULT 0 NOT NULL,
	`is_completed` integer DEFAULT false NOT NULL,
	`stopped_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_playback_history_user` ON `jf_playback_history` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_playback_history_stopped` ON `jf_playback_history` (`stopped_at`);--> statement-breakpoint
CREATE TABLE `jf_plugins` (
	`plugin_id` text PRIMARY KEY NOT NULL,
	`is_installed` integer,
	`is_enabled` integer,
	`config_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `jf_user_playback` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position_ticks` integer DEFAULT 0 NOT NULL,
	`text_position` text,
	`is_played` integer DEFAULT false NOT NULL,
	`favorited_at` integer,
	`play_count` integer DEFAULT 0 NOT NULL,
	`last_played_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`user_id`, `item_id`),
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_user_playback_item` ON `jf_user_playback` (`item_id`);--> statement-breakpoint
CREATE TABLE `jf_user_preferences` (
	`user_id` text NOT NULL,
	`pref_key` text NOT NULL,
	`data_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`user_id`, `pref_key`)
);
--> statement-breakpoint
CREATE TABLE `subtitle_searches` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`status` text NOT NULL,
	`found_in` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`first_searched_at` integer NOT NULL,
	`last_searched_at` integer NOT NULL,
	`next_search_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subtitle_searches_status_check" CHECK("subtitle_searches"."status" IN ('found', 'missing')),
	CONSTRAINT "subtitle_searches_found_in_check" CHECK("subtitle_searches"."found_in" IS NULL OR "subtitle_searches"."found_in" IN ('fetched', 'stored', 'embedded'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subtitle_searches_file_live_idx` ON `subtitle_searches` (`file_id`) WHERE "subtitle_searches"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subtitle_searches_due_idx` ON `subtitle_searches` (`next_search_at`) WHERE "subtitle_searches"."next_search_at" IS NOT NULL AND "subtitle_searches"."deleted_at" IS NULL;