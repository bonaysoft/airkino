-- Adjusted after generation (as 20261206191733 did): D1 keeps foreign keys on, so dropping `jobs` in the
-- table swap below cascades to `storage_unidentified_files`. Its rows are kept aside and put back.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__keep_storage_unidentified_files` AS SELECT * FROM `storage_unidentified_files`;--> statement-breakpoint
CREATE TABLE `__new_jobs` (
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
	CONSTRAINT "jobs_kind_check" CHECK("__new_jobs"."kind" IN ('background_task', 'subscription_check', 'storage_scan', 'event_delivery', 'notification_test', 'license_sync', 'license_claim')),
	CONSTRAINT "jobs_status_check" CHECK("__new_jobs"."status" IN ('queued', 'running', 'succeeded', 'failed'))
);
--> statement-breakpoint
INSERT INTO `__new_jobs`("id", "kind", "dedupe_key", "payload", "progress", "status", "attempts", "run_after", "lease_owner", "lease_expires_at", "result", "error", "requested_by_user_id", "started_at", "finished_at", "created_at", "updated_at", "deleted_at") SELECT "id", "kind", "dedupe_key", "payload", "progress", "status", "attempts", "run_after", "lease_owner", "lease_expires_at", "result", "error", "requested_by_user_id", "started_at", "finished_at", "created_at", "updated_at", "deleted_at" FROM `jobs`;--> statement-breakpoint
DROP TABLE `jobs`;--> statement-breakpoint
ALTER TABLE `__new_jobs` RENAME TO `jobs`;--> statement-breakpoint
INSERT INTO `storage_unidentified_files` SELECT * FROM `__keep_storage_unidentified_files`;--> statement-breakpoint
DROP TABLE `__keep_storage_unidentified_files`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_kind_key_unfinished_idx` ON `jobs` (`kind`,`dedupe_key`) WHERE "jobs"."status" IN ('queued', 'running') AND "jobs"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `jobs_kind_key_created_idx` ON `jobs` (`kind`,`dedupe_key`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_kind_created_idx` ON `jobs` (`kind`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_requester_idx` ON `jobs` (`requested_by_user_id`);