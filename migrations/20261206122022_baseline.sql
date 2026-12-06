CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `accounts_user_idx` ON `accounts` (`user_id`);--> statement-breakpoint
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
	`kind` text DEFAULT 'jellyfin' NOT NULL,
	`name` text NOT NULL,
	`secret_hash` text NOT NULL,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "app_passwords_kind_check" CHECK("app_passwords"."kind" IN ('jellyfin', 'stremio'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_passwords_secret_live_idx` ON `app_passwords` (`secret_hash`) WHERE "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `app_passwords_user_created_live_idx` ON `app_passwords` (`user_id`,`created_at`) WHERE "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `app_passwords_user_stremio_live_idx` ON `app_passwords` (`user_id`) WHERE "app_passwords"."kind" = 'stremio' AND "app_passwords"."deleted_at" IS NULL;--> statement-breakpoint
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
CREATE TABLE `connector_login_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`purpose` text DEFAULT 'connector' NOT NULL,
	`method` text NOT NULL,
	`state_encrypted` text,
	`challenge_json` text,
	`response_hash` text,
	`response_submitted_at` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "connector_login_attempts_purpose_check" CHECK("connector_login_attempts"."purpose" IN ('connector', 'music_source')),
	CONSTRAINT "connector_login_attempts_status_check" CHECK("connector_login_attempts"."status" IN ('pending', 'connected', 'expired'))
);
--> statement-breakpoint
CREATE INDEX `connector_login_attempts_user_idx` ON `connector_login_attempts` (`user_id`);--> statement-breakpoint
CREATE TABLE `connectors` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`external_account_id` text NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`avatar_url` text,
	`settings_json` text DEFAULT '{}' NOT NULL,
	`credentials_encrypted` text,
	`status` text DEFAULT 'connected' NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`last_synced_at` integer,
	`last_error` text,
	`last_result_json` text,
	`playlists` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "connectors_status_check" CHECK("connectors"."status" IN ('connected', 'reauth_required', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connectors_user_kind_live_idx` ON `connectors` (`user_id`,`kind`) WHERE "connectors"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `connectors_enabled_live_idx` ON `connectors` (`is_enabled`) WHERE "connectors"."is_enabled" = 1 AND "connectors"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `download_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`download_id` text NOT NULL,
	`storage_id` text NOT NULL,
	`idempotency_key` text,
	`request_hash` text,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text,
	`file_idx` integer,
	`file_count` integer,
	`total_bytes` integer NOT NULL,
	`part_size_bytes` integer NOT NULL,
	`part_count` integer NOT NULL,
	`provider_upload_id` text NOT NULL,
	`status` text NOT NULL,
	`completed_parts_json` text DEFAULT '[]' NOT NULL,
	`result_etag` text,
	`expires_at` integer NOT NULL,
	`completed_at` integer,
	`canceled_at` integer,
	`filing_retry_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`download_id`) REFERENCES `downloads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "download_uploads_status_check" CHECK("download_uploads"."status" IN ('open', 'completed', 'canceled'))
);
--> statement-breakpoint
CREATE INDEX `download_uploads_download_created_live_idx` ON `download_uploads` (`download_id`,`created_at`) WHERE "download_uploads"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `download_uploads_download_idempotency_live_idx` ON `download_uploads` (`download_id`,`idempotency_key`) WHERE "download_uploads"."idempotency_key" IS NOT NULL AND "download_uploads"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `downloader_join_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`downloader_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloader_join_codes_code_hash_live_idx` ON `downloader_join_codes` (`code_hash`) WHERE "downloader_join_codes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `downloader_join_codes_downloader_unused_idx` ON `downloader_join_codes` (`downloader_id`) WHERE "downloader_join_codes"."used_at" IS NULL AND "downloader_join_codes"."revoked_at" IS NULL AND "downloader_join_codes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `downloader_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`downloader_id` text NOT NULL,
	`public_key_json` text NOT NULL,
	`key_thumbprint` text NOT NULL,
	`name` text,
	`agent_version` text,
	`platform` text,
	`joined_at` integer NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloader_nodes_downloader_key_live_idx` ON `downloader_nodes` (`downloader_id`,`key_thumbprint`) WHERE "downloader_nodes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `downloaders` (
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
	CONSTRAINT "downloaders_kind_check" CHECK("downloaders"."kind" IN ('airkino_agent', 'airkino_cloud')),
	CONSTRAINT "downloaders_health_status_check" CHECK("downloaders"."health_status" IN ('unknown', 'online', 'offline')),
	CONSTRAINT "downloaders_attachment_status_check" CHECK("downloaders"."attachment_status" IS NULL OR "downloaders"."attachment_status" IN ('pending', 'joined', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloaders_hosted_kind_live_idx` ON `downloaders` (`kind`) WHERE "downloaders"."kind" = 'airkino_cloud' AND "downloaders"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `downloads` (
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
	FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "downloads_status_check" CHECK("downloads"."status" IN ('queued', 'submitting', 'submissionUnknown', 'submitted', 'running', 'pausing', 'paused', 'resuming', 'completed', 'failed', 'canceled')),
	CONSTRAINT "downloads_resource_kind_check" CHECK("downloads"."resource_kind" IN ('release', 'music_track')),
	CONSTRAINT "downloads_stage_check" CHECK("downloads"."stage" IS NULL OR "downloads"."stage" IN ('downloading', 'uploading')),
	CONSTRAINT "downloads_queue_reason_check" CHECK("downloads"."queue_reason" IS NULL OR "downloads"."queue_reason" IN ('account-limit', 'pool-full'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloads_user_idempotency_live_idx` ON `downloads` (`user_id`,`idempotency_key`) WHERE "downloads"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `downloads_user_created_idx` ON `downloads` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `downloads_status_updated_idx` ON `downloads` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `downloads_downloader_node_idx` ON `downloads` (`downloader_node_id`) WHERE "downloads"."downloader_node_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `downloads_request_created_idx` ON `downloads` (`request_id`,`created_at`) WHERE "downloads"."request_id" IS NOT NULL AND "downloads"."deleted_at" IS NULL;--> statement-breakpoint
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
CREATE TABLE `hosted_download_usage` (
	`period` text PRIMARY KEY NOT NULL,
	`downloaded_bytes` integer DEFAULT 0 NOT NULL,
	`uploaded_bytes` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `indexer_checks` (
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
	CONSTRAINT "indexer_checks_kind_check" CHECK("indexer_checks"."kind" IN ('probe', 'search'))
);
--> statement-breakpoint
CREATE INDEX `indexer_checks_indexer_checked_idx` ON `indexer_checks` (`indexer_id`,`checked_at`);--> statement-breakpoint
CREATE INDEX `indexer_checks_checked_idx` ON `indexer_checks` (`checked_at`);--> statement-breakpoint
CREATE TABLE `indexers` (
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
	CONSTRAINT "indexers_kind_check" CHECK("indexers"."kind" IN ('prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease')),
	CONSTRAINT "indexers_health_status_check" CHECK("indexers"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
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
CREATE TABLE `metadata_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`role` text NOT NULL,
	`connection` text,
	`description` text,
	`credentials_encrypted` text,
	`options` text NOT NULL,
	`is_enabled` integer NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`health_retry_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "metadata_sources_provider_check" CHECK("metadata_sources"."provider" IN ('tmdb', 'musicbrainz', 'openlibrary', 'omdb', 'fanart', 'mdblist', 'bangumi', 'tvmaze', 'anizip', 'doubanbook', 'assrt', 'opensubtitles')),
	CONSTRAINT "metadata_sources_role_check" CHECK("metadata_sources"."role" IN ('primary', 'addon', 'subtitles')),
	CONSTRAINT "metadata_sources_connection_check" CHECK(("metadata_sources"."role" = 'primary') = ("metadata_sources"."connection" IS NOT NULL) AND ("metadata_sources"."connection" IS NULL OR "metadata_sources"."connection" IN ('proxy', 'direct'))),
	CONSTRAINT "metadata_sources_health_status_check" CHECK("metadata_sources"."health_status" IN ('unknown', 'online', 'offline', 'quota'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `metadata_sources_single_live_idx` ON `metadata_sources` (`role`,`provider`) WHERE "metadata_sources"."role" <> 'primary' AND "metadata_sources"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `metadata_sources_primary_live_idx` ON `metadata_sources` (`provider`,`created_at`) WHERE "metadata_sources"."role" = 'primary' AND "metadata_sources"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `music_source_availability` (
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
	CONSTRAINT "music_source_availability_status_check" CHECK("music_source_availability"."status" IN ('available', 'unavailable', 'unknown')),
	CONSTRAINT "music_source_availability_reason_check" CHECK("music_source_availability"."reason" IS NULL OR "music_source_availability"."reason" IN ('membership_required', 'purchase_required', 'trial_only', 'region_restricted', 'removed_or_unlicensed', 'authentication_required', 'risk_control', 'rate_limited', 'provider_unavailable', 'provider_error', 'malformed_response'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_source_availability_source_item_idx` ON `music_source_availability` (`music_source_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `music_source_availability_item_idx` ON `music_source_availability` (`item_id`);--> statement-breakpoint
CREATE TABLE `music_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`external_account_id` text NOT NULL,
	`display_name` text DEFAULT '' NOT NULL,
	`avatar_url` text,
	`credentials_encrypted` text NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "music_sources_status_check" CHECK("music_sources"."status" IN ('connected', 'reauth_required', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_sources_platform_live_idx` ON `music_sources` (`platform`) WHERE "music_sources"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `notification_channels` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`config` text NOT NULL,
	`secrets_encrypted` text,
	`secret_hints` text NOT NULL,
	`language` text NOT NULL,
	`events` text,
	`last_sent_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notification_channels_kind_check" CHECK("notification_channels"."kind" IN ('telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook')),
	CONSTRAINT "notification_channels_language_check" CHECK("notification_channels"."language" IN ('zh', 'en'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notification_channels_user_live_idx` ON `notification_channels` (`user_id`) WHERE "notification_channels"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `notification_deliveries` (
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
	CONSTRAINT "notification_deliveries_status_check" CHECK("notification_deliveries"."status" IN ('pending', 'sending', 'sent', 'failed')),
	CONSTRAINT "notification_deliveries_event_check" CHECK("notification_deliveries"."event" IN ('request-pending', 'request-completed', 'request-rejected', 'new-episode', 'new-book', 'new-works', 'fulfilment-failed', 'download-failed', 'health', 'scan-unidentified'))
);
--> statement-breakpoint
CREATE INDEX `notification_deliveries_group_idx` ON `notification_deliveries` (`channel_id`,`group_key`,`status`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_due_idx` ON `notification_deliveries` (`status`,`deliver_after`);--> statement-breakpoint
CREATE INDEX `notification_deliveries_sent_idx` ON `notification_deliveries` (`status`,`sent_at`);--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`public_key` text NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`counter` integer NOT NULL,
	`device_type` text NOT NULL,
	`backed_up` integer NOT NULL,
	`transports` text,
	`aaguid` text,
	`created_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `passkeys_user_idx` ON `passkeys` (`user_id`);--> statement-breakpoint
CREATE INDEX `passkeys_credential_idx` ON `passkeys` (`credential_id`);--> statement-breakpoint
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
CREATE TABLE `requests` (
	`id` text PRIMARY KEY NOT NULL,
	`requested_by_user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`status` text NOT NULL,
	`rejection_reason` text,
	`subscription_id` text,
	`fulfilment` text,
	`fulfilment_message` text,
	`fulfilment_found` integer,
	`fulfilment_rejections_json` text,
	`last_searched_at` integer,
	`next_search_at` integer,
	`next_air_date` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "requests_status_check" CHECK("requests"."status" IN ('pending', 'approved', 'completed', 'rejected')),
	CONSTRAINT "requests_fulfilment_check" CHECK("requests"."fulfilment" IS NULL OR "requests"."fulfilment" IN ('waiting', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `requests_item_open_idx` ON `requests` (`item_id`) WHERE "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_subscription_idx` ON `requests` (`subscription_id`) WHERE "requests"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `requests_requester_created_live_idx` ON `requests` (`requested_by_user_id`,`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_created_live_idx` ON `requests` (`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_next_search_live_idx` ON `requests` (`next_search_at`) WHERE "requests"."next_search_at" IS NOT NULL AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`impersonated_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_unique` ON `sessions` (`token`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `sign_in_lockouts` (
	`email` text PRIMARY KEY NOT NULL,
	`failures` integer NOT NULL,
	`locked_until` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `site_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text,
	`value_encrypted` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "site_settings_key_check" CHECK("site_settings"."key" IN ('instance_secret', 'site_origin', 'mail_from', 'trakt_app', 'music_auto_tagging', 'stremio_live_stream_limit', 'downloader_order', 'pause_limit_minutes', 'metadata_busy_until', 'fulfilment_rules', 'metadata_preferences', 'subtitle_preferences', 'subtitle_translation_key', 'notification_routes', 'cloud_registration', 'cloud_registration_key')),
	CONSTRAINT "site_settings_value_check" CHECK(("site_settings"."value" IS NULL) <> ("site_settings"."value_encrypted" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `song_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`recording_key` text,
	`album_key` text,
	`checked_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `song_matches_item_live_idx` ON `song_matches` (`item_id`) WHERE "song_matches"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `song_matches_not_found_idx` ON `song_matches` (`checked_at`) WHERE "song_matches"."recording_key" IS NULL AND "song_matches"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `storages` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`bucket` text NOT NULL,
	`region` text DEFAULT 'auto' NOT NULL,
	`prefix` text,
	`capacity_bytes` integer,
	`credentials_encrypted` text NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`failed_check_count` integer DEFAULT 0 NOT NULL,
	`is_failure_alerted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "storages_kind_check" CHECK("storages"."kind" IN ('s3', 'zpan', 'google_drive', 'onedrive')),
	CONSTRAINT "storages_health_status_check" CHECK("storages"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
CREATE INDEX `storages_created_live_idx` ON `storages` (`created_at`) WHERE "storages"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `storages_default_live_idx` ON `storages` (`is_default`) WHERE "storages"."is_default" = 1 AND "storages"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `subscription_items` (
	`id` text PRIMARY KEY NOT NULL,
	`subscription_id` text NOT NULL,
	`item_id` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subscription_items_state_check" CHECK("subscription_items"."state" IN ('seen', 'watched', 'requested', 'skipped', 'waiting'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscription_items_subscription_item_live_idx` ON `subscription_items` (`subscription_id`,`item_id`) WHERE "subscription_items"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscription_items_item_idx` ON `subscription_items` (`item_id`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`source_key` text NOT NULL,
	`item_id` text,
	`connector_id` text,
	`list_id` text,
	`action` text NOT NULL,
	`scope` text,
	`book_formats` text,
	`title` text,
	`url` text,
	`frequency` text,
	`new_count` integer DEFAULT 0 NOT NULL,
	`last_result` text,
	`last_error` text,
	`next_check_at` integer,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`connector_id`) REFERENCES `connectors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`list_id`) REFERENCES `jf_custom_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subscriptions_source_check" CHECK("subscriptions"."source" IN ('artist', 'author', 'series', 'list', 'playlist', 'account')),
	CONSTRAINT "subscriptions_action_check" CHECK("subscriptions"."action" IN ('mark', 'notify', 'request')),
	CONSTRAINT "subscriptions_scope_check" CHECK("subscriptions"."scope" IS NULL OR "subscriptions"."scope" IN ('new', 'all')),
	CONSTRAINT "subscriptions_book_formats_check" CHECK("subscriptions"."book_formats" IS NULL OR "subscriptions"."book_formats" IN ('ebook', 'audiobook', 'both')),
	CONSTRAINT "subscriptions_frequency_check" CHECK("subscriptions"."frequency" IS NULL OR "subscriptions"."frequency" IN ('daily', 'weekly'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_user_source_live_idx` ON `subscriptions` (`user_id`,`source`,`source_key`) WHERE "subscriptions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_source_created_live_idx` ON `subscriptions` (`source`,`created_at`) WHERE "subscriptions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_next_check_live_idx` ON `subscriptions` (`next_check_at`) WHERE "subscriptions"."next_check_at" IS NOT NULL AND "subscriptions"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_connector_idx` ON `subscriptions` (`connector_id`) WHERE "subscriptions"."connector_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_list_idx` ON `subscriptions` (`list_id`) WHERE "subscriptions"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_item_idx` ON `subscriptions` (`item_id`) WHERE "subscriptions"."item_id" IS NOT NULL;--> statement-breakpoint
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
CREATE INDEX `subtitle_searches_due_idx` ON `subtitle_searches` (`next_search_at`) WHERE "subtitle_searches"."next_search_at" IS NOT NULL AND "subtitle_searches"."deleted_at" IS NULL;--> statement-breakpoint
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
	CONSTRAINT "unidentified_files_status_check" CHECK("unidentified_files"."status" IN ('unidentified', 'matched', 'skipped')),
	CONSTRAINT "unidentified_files_reason_check" CHECK("unidentified_files"."reason" IN ('no_match', 'failed')),
	CONSTRAINT "unidentified_files_collection_type_check" CHECK("unidentified_files"."collection_type" IN ('movies', 'tvshows')),
	CONSTRAINT "unidentified_files_match_kind_check" CHECK("unidentified_files"."match_kind" IS NULL OR "unidentified_files"."match_kind" IN ('movie', 'tv'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unidentified_files_object_live_idx` ON `unidentified_files` (`storage_id`,`object_key`) WHERE "unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `unidentified_files_status_live_idx` ON `unidentified_files` (`status`,`created_at`) WHERE "unidentified_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `unidentified_files_scan_idx` ON `unidentified_files` (`scan_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'user',
	`disabled` integer DEFAULT false NOT NULL,
	`ban_reason` text,
	`ban_expires` integer,
	`must_change_password` integer DEFAULT false NOT NULL,
	`removed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_idx` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `user_settings` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`user_id`, `key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_settings_key_check" CHECK("user_settings"."key" IN ('interface_language', 'metadata_language', 'default_player', 'request_policy'))
);
--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verifications_identifier_idx` ON `verifications` (`identifier`);