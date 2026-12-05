PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_media_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "media_sources_connection_check" CHECK(json_extract("__new_media_sources"."options_json", '$.connection') IN ('proxy', 'direct')),
	CONSTRAINT "media_sources_kind_check" CHECK("__new_media_sources"."kind" IN ('tmdb', 'musicbrainz', 'openlibrary')),
	CONSTRAINT "media_sources_health_status_check" CHECK("__new_media_sources"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
INSERT INTO `__new_media_sources`("id", "description", "kind", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at") SELECT "id", "description", "kind", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at" FROM `media_sources`;--> statement-breakpoint
DROP TABLE `media_sources`;--> statement-breakpoint
ALTER TABLE `__new_media_sources` RENAME TO `media_sources`;--> statement-breakpoint
PRAGMA foreign_keys=ON;