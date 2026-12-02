CREATE TABLE `hosted_download_usage` (
	`period` text PRIMARY KEY NOT NULL,
	`downloaded_bytes` integer DEFAULT 0 NOT NULL,
	`uploaded_bytes` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `instance_registrations` ADD `license_code_hint` text;--> statement-breakpoint
ALTER TABLE `instance_registrations` ADD `activated_at` integer;