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
ALTER TABLE `downloaders` ADD `failed_check_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `is_failure_alerted` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `indexers` ADD `failed_check_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `indexers` ADD `is_failure_alerted` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `storages` ADD `failed_check_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `storages` ADD `is_failure_alerted` integer DEFAULT false NOT NULL;