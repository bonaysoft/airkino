CREATE TABLE `book_library_books` (
	`id` text PRIMARY KEY NOT NULL,
	`book_key` text NOT NULL,
	`title` text NOT NULL,
	`authors_json` text DEFAULT '[]' NOT NULL,
	`first_publish_year` integer,
	`cover_url` text,
	`subjects_json` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `book_library_books_book_key_idx` ON `book_library_books` (`book_key`);--> statement-breakpoint
CREATE TABLE `book_library_files` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`format` text NOT NULL,
	`file_format` text NOT NULL,
	`part_number` integer,
	`title` text NOT NULL,
	`storage_id` text NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`download_id` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`book_id`) REFERENCES `book_library_books`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`download_id`) REFERENCES `downloads`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `book_library_files_storage_object_live_idx` ON `book_library_files` (`storage_id`,`object_key`) WHERE "book_library_files"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `book_library_files_book_idx` ON `book_library_files` (`book_id`,`format`,`part_number`);--> statement-breakpoint
CREATE TABLE `book_progress` (
	`user_id` text NOT NULL,
	`book_key` text NOT NULL,
	`format` text NOT NULL,
	`file_id` text NOT NULL,
	`location` text NOT NULL,
	`fraction` real NOT NULL,
	`chapter` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `book_key`, `format`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `book_progress_user_updated_idx` ON `book_progress` (`user_id`,`updated_at`);--> statement-breakpoint
DROP INDEX `requests_requester_item_open_idx`;--> statement-breakpoint
ALTER TABLE `requests` ADD `book_format` text;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_requester_book_format_open_idx` ON `requests` (`requested_by_user_id`,`media_key`,`book_format`) WHERE "requests"."book_format" IS NOT NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_requester_item_open_idx` ON `requests` (`requested_by_user_id`,`media_key`) WHERE "requests"."season_number" IS NULL AND "requests"."book_format" IS NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;