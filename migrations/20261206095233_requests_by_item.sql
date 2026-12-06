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
	CONSTRAINT "requests_status_check" CHECK("requests"."status" IN ('pending', 'approved', 'completed', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `requests_item_open_idx` ON `requests` (`item_id`) WHERE "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_subscription_idx` ON `requests` (`subscription_id`) WHERE "requests"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `requests_requester_created_live_idx` ON `requests` (`requested_by_user_id`,`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_created_live_idx` ON `requests` (`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_next_search_live_idx` ON `requests` (`next_search_at`) WHERE "requests"."next_search_at" IS NOT NULL AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `downloads` ADD `request_id` text REFERENCES requests(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `downloads` ADD `indexer_id` text REFERENCES indexers(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `downloads_request_created_idx` ON `downloads` (`request_id`,`created_at`) WHERE "downloads"."request_id" IS NOT NULL AND "downloads"."deleted_at" IS NULL;