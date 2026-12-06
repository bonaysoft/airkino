CREATE TABLE `subscription_items` (
	`subscription_id` text NOT NULL,
	`item_id` text NOT NULL,
	`state` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	PRIMARY KEY(`subscription_id`, `item_id`),
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subscription_items_state_check" CHECK("subscription_items"."state" IN ('seen', 'watched', 'requested', 'skipped', 'waiting'))
);
--> statement-breakpoint
CREATE INDEX `subscription_items_item_idx` ON `subscription_items` (`item_id`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source` text NOT NULL,
	`source_key` text NOT NULL,
	`item_id` text,
	`connector_id` text,
	`list_id` text,
	`action` text NOT NULL,
	`scope` text,
	`book_formats` text,
	`title` text,
	`url` text,
	`frequency` text,
	`new_count` integer DEFAULT 0 NOT NULL,
	`last_result` text,
	`last_error` text,
	`next_check_at` integer,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`connector_id`) REFERENCES `connectors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`list_id`) REFERENCES `jf_custom_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subscriptions_source_check" CHECK("subscriptions"."source" IN ('artist', 'author', 'series', 'list', 'playlist', 'account')),
	CONSTRAINT "subscriptions_action_check" CHECK("subscriptions"."action" IN ('mark', 'notify', 'request'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_user_source_idx` ON `subscriptions` (`user_id`,`source`,`source_key`);--> statement-breakpoint
CREATE INDEX `subscriptions_source_key_live_idx` ON `subscriptions` (`source_key`) WHERE "subscriptions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_next_check_idx` ON `subscriptions` (`next_check_at`) WHERE "subscriptions"."next_check_at" IS NOT NULL AND "subscriptions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_connector_idx` ON `subscriptions` (`connector_id`) WHERE "subscriptions"."connector_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_list_idx` ON `subscriptions` (`list_id`) WHERE "subscriptions"."list_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_item_idx` ON `subscriptions` (`item_id`) WHERE "subscriptions"."item_id" IS NOT NULL;--> statement-breakpoint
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
	FOREIGN KEY (`subscription_id`) REFERENCES `subscriptions`(`id`) ON UPDATE no action ON DELETE set null,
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
CREATE INDEX `requests_next_search_live_idx` ON `requests` (`next_search_at`) WHERE "requests"."next_search_at" IS NOT NULL AND "requests"."deleted_at" IS NULL;