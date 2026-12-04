CREATE TABLE `book_annotations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`file_id` text NOT NULL,
	`location` text NOT NULL,
	`quote` text NOT NULL,
	`color` text NOT NULL,
	`note` text,
	`chapter` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `book_library_files`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "book_annotations_color_check" CHECK("book_annotations"."color" IN ('yellow', 'green', 'blue', 'pink', 'purple'))
);
--> statement-breakpoint
CREATE INDEX `book_annotations_user_file_live_idx` ON `book_annotations` (`user_id`,`file_id`) WHERE "book_annotations"."deleted_at" IS NULL;