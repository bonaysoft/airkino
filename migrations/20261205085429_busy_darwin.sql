DROP TABLE `music_artist_profiles`;--> statement-breakpoint
DROP TABLE `music_artworks`;--> statement-breakpoint
ALTER TABLE `music_library_albums` ADD `cover_retry_at` integer DEFAULT 0 NOT NULL;