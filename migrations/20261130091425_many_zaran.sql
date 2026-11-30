PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_storages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`bucket` text NOT NULL,
	`region` text DEFAULT 'auto' NOT NULL,
	`prefix` text,
	`credentials_encrypted` text NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "storages_kind_check" CHECK("__new_storages"."kind" IN ('s3', 'zpan', 'google_drive', 'onedrive')),
	CONSTRAINT "storages_health_status_check" CHECK("__new_storages"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
INSERT INTO `__new_storages`("id", "user_id", "name", "kind", "endpoint", "bucket", "region", "prefix", "credentials_encrypted", "options_json", "is_default", "is_enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "name", "kind", "endpoint", "bucket", "region", "prefix", "credentials_encrypted", "options_json", "is_default", "is_enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at", "deleted_at" FROM `storages`;--> statement-breakpoint
DROP TABLE `storages`;--> statement-breakpoint
ALTER TABLE `__new_storages` RENAME TO `storages`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `storages_user_created_live_idx` ON `storages` (`user_id`,`created_at`) WHERE "storages"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `storages_user_default_live_idx` ON `storages` (`user_id`) WHERE "storages"."is_default" = 1 AND "storages"."deleted_at" IS NULL;