CREATE TABLE `instance_registrations` (
	`id` text PRIMARY KEY NOT NULL,
	`key_thumbprint` text NOT NULL,
	`private_key_encrypted` text NOT NULL,
	`instance_id` text,
	`license_json` text,
	`synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
ALTER TABLE `downloaders` ADD `attachment_id` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `attachment_status` text;--> statement-breakpoint
ALTER TABLE `downloaders` ADD `attachment_error` text;--> statement-breakpoint
CREATE UNIQUE INDEX `downloaders_hosted_kind_idx` ON `downloaders` (`kind`) WHERE "downloaders"."kind" = 'airkino_cloud';