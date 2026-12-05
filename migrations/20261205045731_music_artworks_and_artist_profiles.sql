CREATE TABLE `music_artist_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`artist_key` text NOT NULL,
	`status` text NOT NULL,
	`profile_json` text NOT NULL,
	`checked_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "music_artist_profiles_status_check" CHECK("music_artist_profiles"."status" IN ('found', 'missing'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_artist_profiles_artist_key_live_idx` ON `music_artist_profiles` (`artist_key`) WHERE "music_artist_profiles"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `music_artworks` (
	`id` text PRIMARY KEY NOT NULL,
	`subject_key` text NOT NULL,
	`status` text NOT NULL,
	`image_url` text,
	`thumbnail_url` text,
	`checked_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "music_artworks_status_check" CHECK("music_artworks"."status" IN ('found', 'missing'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_artworks_subject_key_live_idx` ON `music_artworks` (`subject_key`) WHERE "music_artworks"."deleted_at" IS NULL;