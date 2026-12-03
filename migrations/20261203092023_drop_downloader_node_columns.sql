CREATE INDEX `downloads_downloader_node_idx` ON `downloads` (`downloader_node_id`) WHERE "downloads"."downloader_node_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_public_key_json`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_key_thumbprint`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_name`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_agent_version`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_platform`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_joined_at`;--> statement-breakpoint
ALTER TABLE `downloaders` DROP COLUMN `node_last_seen_at`;