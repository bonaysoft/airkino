CREATE TABLE `app_password_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`app_password_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`client_json` text NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`app_password_id`) REFERENCES `app_passwords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_password_sessions_token_live_idx` ON `app_password_sessions` (`token_hash`) WHERE "app_password_sessions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `app_password_sessions_password_idx` ON `app_password_sessions` (`app_password_id`);--> statement-breakpoint
CREATE TABLE `app_passwords` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`secret_hash` text NOT NULL,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_passwords_secret_live_idx` ON `app_passwords` (`secret_hash`) WHERE "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `app_passwords_user_created_live_idx` ON `app_passwords` (`user_id`,`created_at`) WHERE "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `jf_custom_list_items` (
	`id` text PRIMARY KEY NOT NULL,
	`list_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`added_at` text NOT NULL,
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
	`overview` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`tmdb_collection_id` integer,
	`poster_path` text,
	`backdrop_path` text,
	`source` text DEFAULT 'manual' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_jf_custom_lists_kind` ON `jf_custom_lists` (`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_custom_lists_tmdb_collection` ON `jf_custom_lists` (`tmdb_collection_id`);--> statement-breakpoint
CREATE TABLE `jf_libraries` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`collection_type` text NOT NULL,
	`storage_id` text NOT NULL,
	`root_folder_id` text DEFAULT 'root' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jf_live_tv_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`tvg_id` text,
	`number` text,
	`name` text NOT NULL,
	`group_name` text,
	`logo_url` text,
	`stream_url` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `jf_live_tv_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_live_tv_channels_source` ON `jf_live_tv_channels` (`source_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_live_tv_channels_tvg` ON `jf_live_tv_channels` (`tvg_id`);--> statement-breakpoint
CREATE TABLE `jf_live_tv_programs` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`channel_tvg_id` text NOT NULL,
	`title` text NOT NULL,
	`overview` text,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`category` text,
	`icon_url` text,
	FOREIGN KEY (`source_id`) REFERENCES `jf_live_tv_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_live_tv_programs_source` ON `jf_live_tv_programs` (`source_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_live_tv_programs_channel_time` ON `jf_live_tv_programs` (`channel_tvg_id`,`start_date`,`end_date`);--> statement-breakpoint
CREATE TABLE `jf_live_tv_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`user_agent` text,
	`enabled` integer DEFAULT true NOT NULL,
	`last_synced_at` text,
	`last_error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jf_media_files` (
	`id` text PRIMARY KEY NOT NULL,
	`media_item_id` text NOT NULL,
	`storage_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`remote_path` text NOT NULL,
	`file_name` text NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`container` text NOT NULL,
	`media_info_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_files_storage_remote` ON `jf_media_files` (`storage_id`,`remote_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_files_item` ON `jf_media_files` (`media_item_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_files_path` ON `jf_media_files` (`storage_id`,`remote_path`);--> statement-breakpoint
CREATE TABLE `jf_media_items` (
	`id` text PRIMARY KEY NOT NULL,
	`library_id` text NOT NULL,
	`parent_id` text,
	`series_id` text,
	`season_id` text,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`original_title` text,
	`sort_title` text NOT NULL,
	`overview` text,
	`year` integer,
	`premiere_date` text,
	`tmdb_id` integer,
	`imdb_id` text,
	`community_rating` real,
	`genres_json` text,
	`people_json` text,
	`studios_json` text,
	`poster_path` text,
	`backdrop_path` text,
	`still_path` text,
	`season_number` integer,
	`episode_number` integer,
	`runtime_ticks` integer,
	`date_added` text NOT NULL,
	`updated_at` text NOT NULL,
	`tmdb_collection_id` integer,
	FOREIGN KEY (`library_id`) REFERENCES `jf_libraries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_library_type` ON `jf_media_items` (`library_id`,`type`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_parent` ON `jf_media_items` (`parent_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_series` ON `jf_media_items` (`series_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_season` ON `jf_media_items` (`season_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_tmdb` ON `jf_media_items` (`library_id`,`type`,`tmdb_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_items_tmdb_collection` ON `jf_media_items` (`tmdb_collection_id`);--> statement-breakpoint
CREATE TABLE `jf_media_subtitles` (
	`id` text PRIMARY KEY NOT NULL,
	`media_item_id` text,
	`media_file_id` text,
	`storage_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`remote_path` text NOT NULL,
	`file_name` text NOT NULL,
	`language` text DEFAULT 'und' NOT NULL,
	`display_title` text NOT NULL,
	`codec` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`is_forced` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`media_item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`media_file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_jf_media_subtitles_storage_remote` ON `jf_media_subtitles` (`storage_id`,`remote_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_subtitles_item` ON `jf_media_subtitles` (`media_item_id`);--> statement-breakpoint
CREATE INDEX `idx_jf_media_subtitles_file` ON `jf_media_subtitles` (`media_file_id`);--> statement-breakpoint
CREATE TABLE `jf_playback_history` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`item_title` text NOT NULL,
	`item_type` text NOT NULL,
	`client` text,
	`device_name` text,
	`played_seconds` integer DEFAULT 0 NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`stopped_at` text NOT NULL,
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
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jf_user_playback` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position_ticks` integer DEFAULT 0 NOT NULL,
	`is_played` integer DEFAULT false NOT NULL,
	`is_favorite` integer DEFAULT false NOT NULL,
	`play_count` integer DEFAULT 0 NOT NULL,
	`last_played_at` text,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`),
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_jf_user_playback_user` ON `jf_user_playback` (`user_id`);--> statement-breakpoint
CREATE TABLE `jf_user_preferences` (
	`user_id` text NOT NULL,
	`pref_key` text NOT NULL,
	`data_json` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `pref_key`)
);
--> statement-breakpoint
CREATE TABLE `storage_scans` (
	`id` text PRIMARY KEY NOT NULL,
	`storage_id` text NOT NULL,
	`requested_by_user_id` text,
	`path` text NOT NULL,
	`collection_type` text NOT NULL,
	`status` text NOT NULL,
	`cursor` text,
	`added_count` integer DEFAULT 0 NOT NULL,
	`updated_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "storage_scans_collection_type_check" CHECK("storage_scans"."collection_type" IN ('movies', 'tvshows')),
	CONSTRAINT "storage_scans_status_check" CHECK("storage_scans"."status" IN ('queued', 'running', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `storage_scans_created_live_idx` ON `storage_scans` (`created_at`) WHERE "storage_scans"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_scans_unfinished_idx` ON `storage_scans` (`updated_at`) WHERE "storage_scans"."status" IN ('queued', 'running') AND "storage_scans"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `storage_scans_storage_idx` ON `storage_scans` (`storage_id`);--> statement-breakpoint
CREATE INDEX `storage_scans_requester_idx` ON `storage_scans` (`requested_by_user_id`);