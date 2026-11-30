CREATE TABLE `download_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`download_id` text NOT NULL,
	`storage_id` text NOT NULL,
	`idempotency_key` text,
	`request_hash` text,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text,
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
CREATE TABLE `storages` (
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
	CONSTRAINT "storages_kind_check" CHECK("storages"."kind" IN ('s3')),
	CONSTRAINT "storages_health_status_check" CHECK("storages"."health_status" IN ('unknown', 'online', 'offline'))
);
--> statement-breakpoint
CREATE INDEX `storages_user_created_live_idx` ON `storages` (`user_id`,`created_at`) WHERE "storages"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `storages_user_default_live_idx` ON `storages` (`user_id`) WHERE "storages"."is_default" = 1 AND "storages"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `downloads` ADD `storage_id` text REFERENCES storages(id);--> statement-breakpoint
ALTER TABLE `downloads` ADD `info_hash` text;