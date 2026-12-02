CREATE TABLE `import_items` (
	`id` text PRIMARY KEY NOT NULL,
	`connector_id` text,
	`list_id` text,
	`media_key` text NOT NULL,
	`status` text NOT NULL,
	`request_state` text,
	`first_seen_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`connector_id`) REFERENCES `connectors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`list_id`) REFERENCES `import_lists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_items_connector_media_idx` ON `import_items` (`connector_id`,`media_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `import_items_list_media_idx` ON `import_items` (`list_id`,`media_key`);--> statement-breakpoint
CREATE TABLE `import_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`frequency` text NOT NULL,
	`policy` text NOT NULL,
	`item_count` integer DEFAULT 0 NOT NULL,
	`in_library_count` integer DEFAULT 0 NOT NULL,
	`last_synced_at` text,
	`last_error` text,
	`last_result_json` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_lists_user_list_idx` ON `import_lists` (`user_id`,`provider`,`external_id`);--> statement-breakpoint
CREATE TABLE `import_ref_cache` (
	`ref` text PRIMARY KEY NOT NULL,
	`media_key` text,
	`resolved_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `member_never_get` (
	`user_id` text NOT NULL,
	`media_key` text NOT NULL,
	`title` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `media_key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
