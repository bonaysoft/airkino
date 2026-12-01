CREATE TABLE `requests` (
	`id` text PRIMARY KEY NOT NULL,
	`requested_by_user_id` text NOT NULL,
	`media_key` text NOT NULL,
	`season_number` integer,
	`status` text NOT NULL,
	`rejection_reason` text,
	`download_id` text,
	`display_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`requested_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`download_id`) REFERENCES `downloads`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "requests_status_check" CHECK("requests"."status" IN ('pending', 'approved', 'completed', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `requests_requester_item_open_idx` ON `requests` (`requested_by_user_id`,`media_key`) WHERE "requests"."season_number" IS NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_requester_season_open_idx` ON `requests` (`requested_by_user_id`,`media_key`,`season_number`) WHERE "requests"."season_number" IS NOT NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_requester_created_live_idx` ON `requests` (`requested_by_user_id`,`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_created_live_idx` ON `requests` (`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_download_idx` ON `requests` (`download_id`);