CREATE TABLE `book_identities` (
	`media_key` text PRIMARY KEY NOT NULL,
	`work_key` text,
	`douban_author_ids` text,
	`retry_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `reading_cards` (
	`media_key` text PRIMARY KEY NOT NULL,
	`card` text,
	`retry_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
