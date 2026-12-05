ALTER TABLE `music_collections` ADD `cover_retry_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `music_library_albums` ADD `requested_key` text;