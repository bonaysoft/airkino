CREATE TABLE `downloader_join_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`downloader_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloader_join_codes_code_hash_live_idx` ON `downloader_join_codes` (`code_hash`) WHERE "downloader_join_codes"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `downloader_join_codes_downloader_unused_idx` ON `downloader_join_codes` (`downloader_id`) WHERE "downloader_join_codes"."used_at" IS NULL AND "downloader_join_codes"."revoked_at" IS NULL AND "downloader_join_codes"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_public_key_json` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_key_thumbprint` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_name` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_agent_version` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `node_joined_at` text;