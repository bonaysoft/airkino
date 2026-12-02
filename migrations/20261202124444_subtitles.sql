CREATE TABLE `fetched_subtitles` (
	`id` text PRIMARY KEY NOT NULL,
	`media_file_id` text NOT NULL,
	`language` text NOT NULL,
	`bilingual` integer DEFAULT false NOT NULL,
	`origin` text NOT NULL,
	`source_ref` text,
	`release_name` text,
	`format` text NOT NULL,
	`content` text NOT NULL,
	`sync_scale` real,
	`sync_offset_ms` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`media_file_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `fetched_subtitles_file_idx` ON `fetched_subtitles` (`media_file_id`);--> statement-breakpoint
CREATE INDEX `fetched_subtitles_origin_created_idx` ON `fetched_subtitles` (`origin`,`created_at`);--> statement-breakpoint
CREATE TABLE `subtitle_preferences` (
	`id` text PRIMARY KEY NOT NULL,
	`primary_language` text DEFAULT 'zh-Hans' NOT NULL,
	`fallback_language` text,
	`extra_language` text,
	`prefer_bilingual` integer DEFAULT true NOT NULL,
	`embedded_counts` integer DEFAULT true NOT NULL,
	`retry_interval` text DEFAULT 'daily' NOT NULL,
	`retry_days` integer DEFAULT 30 NOT NULL,
	`auto_sync` integer DEFAULT true NOT NULL,
	`translation_enabled` integer DEFAULT false NOT NULL,
	`translation_base_url` text,
	`translation_model` text DEFAULT 'gpt-4o-mini' NOT NULL,
	`translation_key_encrypted` text,
	`translation_key_hint` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "subtitle_preferences_retry_days_check" CHECK("subtitle_preferences"."retry_days" IN (0, 7, 30, 90)),
	CONSTRAINT "subtitle_preferences_retry_interval_check" CHECK("subtitle_preferences"."retry_interval" IN ('daily', 'weekly'))
);
--> statement-breakpoint
CREATE TABLE `subtitle_searches` (
	`media_file_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`found_in` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`first_searched_at` integer NOT NULL,
	`last_searched_at` integer NOT NULL,
	`next_search_at` integer,
	FOREIGN KEY (`media_file_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subtitle_searches_status_check" CHECK("subtitle_searches"."status" IN ('found', 'missing'))
);
--> statement-breakpoint
CREATE INDEX `subtitle_searches_due_idx` ON `subtitle_searches` (`next_search_at`) WHERE "subtitle_searches"."next_search_at" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `subtitle_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`credentials_encrypted` text,
	`username` text,
	`status` text,
	`message` text,
	`reset_at` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "subtitle_sources_id_check" CHECK("subtitle_sources"."id" IN ('assrt', 'opensubtitles'))
);
