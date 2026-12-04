CREATE TABLE `novel_follows` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`media_key` text NOT NULL,
	`title` text NOT NULL,
	`author` text DEFAULT '' NOT NULL,
	`cover_url` text,
	`new_chapters` integer DEFAULT 0 NOT NULL,
	`ended_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `novel_follows_user_novel_idx` ON `novel_follows` (`user_id`,`media_key`);--> statement-breakpoint
CREATE INDEX `novel_follows_novel_live_idx` ON `novel_follows` (`media_key`) WHERE "novel_follows"."ended_at" IS NULL;--> statement-breakpoint
CREATE TABLE `novel_watches` (
	`media_key` text PRIMARY KEY NOT NULL,
	`last_chapter_id` text,
	`last_chapter_title` text,
	`chapter_count` integer NOT NULL,
	`checked_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `novel_watches_checked_idx` ON `novel_watches` (`checked_at`);