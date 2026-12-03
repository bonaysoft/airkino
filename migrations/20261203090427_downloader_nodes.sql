CREATE TABLE `downloader_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`downloader_id` text NOT NULL,
	`public_key_json` text NOT NULL,
	`key_thumbprint` text NOT NULL,
	`name` text,
	`agent_version` text,
	`platform` text,
	`joined_at` integer NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `downloader_nodes_downloader_key_live_idx` ON `downloader_nodes` (`downloader_id`,`key_thumbprint`) WHERE "downloader_nodes"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `downloads` ADD `downloader_node_id` text REFERENCES downloader_nodes(id);--> statement-breakpoint
ALTER TABLE `downloads` ADD `queue_reason` text;