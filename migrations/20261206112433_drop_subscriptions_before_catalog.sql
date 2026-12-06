DROP TABLE `connector_playlists`;--> statement-breakpoint
DROP TABLE `import_items`;--> statement-breakpoint
DROP TABLE `import_lists`;--> statement-breakpoint
DROP TABLE `import_ref_cache`;--> statement-breakpoint
DROP TABLE `subscriptions`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_requests` (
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
	CONSTRAINT "requests_status_check" CHECK("__new_requests"."status" IN ('pending', 'approved', 'completed', 'rejected'))
);
--> statement-breakpoint
INSERT INTO `__new_requests`("id", "requested_by_user_id", "item_id", "status", "rejection_reason", "subscription_id", "fulfilment", "fulfilment_message", "fulfilment_found", "fulfilment_rejections_json", "last_searched_at", "next_search_at", "next_air_date", "created_at", "updated_at", "deleted_at") SELECT "id", "requested_by_user_id", "item_id", "status", "rejection_reason", "subscription_id", "fulfilment", "fulfilment_message", "fulfilment_found", "fulfilment_rejections_json", "last_searched_at", "next_search_at", "next_air_date", "created_at", "updated_at", "deleted_at" FROM `requests`;--> statement-breakpoint
DROP TABLE `requests`;--> statement-breakpoint
ALTER TABLE `__new_requests` RENAME TO `requests`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_item_open_idx` ON `requests` (`item_id`) WHERE "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_subscription_idx` ON `requests` (`subscription_id`) WHERE "requests"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `requests_requester_created_live_idx` ON `requests` (`requested_by_user_id`,`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_created_live_idx` ON `requests` (`created_at`) WHERE "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `requests_next_search_live_idx` ON `requests` (`next_search_at`) WHERE "requests"."next_search_at" IS NOT NULL AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `connectors` ADD `playlists` text DEFAULT '[]' NOT NULL;