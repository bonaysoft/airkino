PRAGMA foreign_keys=OFF;--> statement-breakpoint
DELETE FROM `metadata_sources` WHERE `provider` = 'doubanbook';--> statement-breakpoint
CREATE TABLE `__new_metadata_sources` (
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
	CONSTRAINT "metadata_sources_provider_check" CHECK("__new_metadata_sources"."provider" IN ('tmdb', 'musicbrainz', 'openlibrary', 'omdb', 'fanart', 'mdblist', 'bangumi', 'tvmaze', 'anizip', 'assrt', 'opensubtitles')),
	CONSTRAINT "metadata_sources_role_check" CHECK("__new_metadata_sources"."role" IN ('primary', 'addon', 'subtitles')),
	CONSTRAINT "metadata_sources_connection_check" CHECK(("__new_metadata_sources"."role" = 'primary') = ("__new_metadata_sources"."connection" IS NOT NULL) AND ("__new_metadata_sources"."connection" IS NULL OR "__new_metadata_sources"."connection" IN ('proxy', 'direct'))),
	CONSTRAINT "metadata_sources_health_status_check" CHECK("__new_metadata_sources"."health_status" IN ('unknown', 'online', 'offline', 'quota'))
);
--> statement-breakpoint
INSERT INTO `__new_metadata_sources`("id", "provider", "role", "connection", "description", "credentials_encrypted", "options", "is_enabled", "health_status", "health_message", "health_checked_at", "health_retry_at", "created_at", "updated_at", "deleted_at") SELECT "id", "provider", "role", "connection", "description", "credentials_encrypted", "options", "is_enabled", "health_status", "health_message", "health_checked_at", "health_retry_at", "created_at", "updated_at", "deleted_at" FROM `metadata_sources`;--> statement-breakpoint
DROP TABLE `metadata_sources`;--> statement-breakpoint
ALTER TABLE `__new_metadata_sources` RENAME TO `metadata_sources`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `metadata_sources_single_live_idx` ON `metadata_sources` (`role`,`provider`) WHERE "metadata_sources"."role" <> 'primary' AND "metadata_sources"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `metadata_sources_primary_live_idx` ON `metadata_sources` (`provider`,`created_at`) WHERE "metadata_sources"."role" = 'primary' AND "metadata_sources"."deleted_at" IS NULL;