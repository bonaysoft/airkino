PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_downloaders` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_encrypted` text NOT NULL,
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
	CONSTRAINT "downloaders_kind_check" CHECK("__new_downloaders"."kind" IN ('agent', 'hosted', 'airkino_agent', 'airkino_cloud')),
	CONSTRAINT "downloaders_health_status_check" CHECK("__new_downloaders"."health_status" IN ('unknown', 'online', 'offline')),
	CONSTRAINT "downloaders_attachment_status_check" CHECK("__new_downloaders"."attachment_status" IS NULL OR "__new_downloaders"."attachment_status" IN ('pending', 'joined', 'failed'))
);
--> statement-breakpoint
INSERT INTO `__new_downloaders`("id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at") SELECT "id", "description", "kind", "endpoint", "credentials_encrypted", "options_json", "is_enabled", "health_status", "health_message", "health_checked_at", "failed_check_count", "is_failure_alerted", "attachment_id", "attachment_status", "attachment_error", "created_at", "updated_at", "deleted_at" FROM `downloaders`;--> statement-breakpoint
DROP TABLE `downloaders`;--> statement-breakpoint
ALTER TABLE `__new_downloaders` RENAME TO `downloaders`;--> statement-breakpoint
PRAGMA defer_foreign_keys=OFF;--> statement-breakpoint
CREATE UNIQUE INDEX `downloaders_hosted_kind_live_idx` ON `downloaders` (`kind`) WHERE "downloaders"."kind" IN ('hosted', 'airkino_cloud') AND "downloaders"."deleted_at" IS NULL;