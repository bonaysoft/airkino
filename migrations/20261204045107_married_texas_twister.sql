ALTER TABLE `music_tracks` ADD `recording_key` text;--> statement-breakpoint
ALTER TABLE `music_tracks` ADD `album_key` text;--> statement-breakpoint
ALTER TABLE `music_tracks` ADD `musicbrainz_checked_at` text;--> statement-breakpoint
CREATE INDEX `music_tracks_musicbrainz_checked_idx` ON `music_tracks` (`musicbrainz_checked_at`);