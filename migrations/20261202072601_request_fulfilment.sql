CREATE TABLE `fulfilment_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`rules_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `indexer_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`indexer_id` text NOT NULL,
	`kind` text NOT NULL,
	`checked_at` integer NOT NULL,
	`ok` integer NOT NULL,
	`latency_ms` integer NOT NULL,
	`result_count` integer,
	`message` text,
	FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `indexer_checks_indexer_checked_idx` ON `indexer_checks` (`indexer_id`,`checked_at`);--> statement-breakpoint
CREATE INDEX `indexer_checks_checked_idx` ON `indexer_checks` (`checked_at`);--> statement-breakpoint
CREATE TABLE `indexer_preferences` (
	`indexer_id` text PRIMARY KEY NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`media_kinds_json` text DEFAULT '["video","music","book"]' NOT NULL,
	FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `never_get` (
	`media_key` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `request_policies` (
	`user_id` text PRIMARY KEY NOT NULL,
	`auto_approve` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `requests` ADD `follow` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `requests` ADD `fulfilment` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `fulfilment_message` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `last_searched_at` integer;--> statement-breakpoint
ALTER TABLE `requests` ADD `next_search_at` integer;--> statement-breakpoint
ALTER TABLE `requests` ADD `next_air_date` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `release_title` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `release_indexer` text;--> statement-breakpoint
ALTER TABLE `requests` ADD `release_grade` text;--> statement-breakpoint
CREATE INDEX `requests_next_search_live_idx` ON `requests` (`next_search_at`) WHERE "requests"."next_search_at" IS NOT NULL AND "requests"."deleted_at" IS NULL;