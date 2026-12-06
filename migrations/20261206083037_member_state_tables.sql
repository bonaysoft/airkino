CREATE TABLE `connector_playlists` (
	`id` text PRIMARY KEY NOT NULL,
	`connector_id` text NOT NULL,
	`external_id` text NOT NULL,
	`title` text NOT NULL,
	`details` text NOT NULL,
	`list_id` text,
	`is_requesting_songs` integer DEFAULT false NOT NULL,
	`requests_checked_at` integer,
	`synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`connector_id`) REFERENCES `connectors`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`list_id`) REFERENCES `jf_custom_lists`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connector_playlists_connector_external_live_idx` ON `connector_playlists` (`connector_id`,`external_id`) WHERE "connector_playlists"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `connector_playlists_list_idx` ON `connector_playlists` (`list_id`);--> statement-breakpoint
CREATE TABLE `music_source_availability` (
	`id` text PRIMARY KEY NOT NULL,
	`music_source_id` text NOT NULL,
	`item_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`provider_code` text,
	`provider_details_json` text DEFAULT '{}' NOT NULL,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`music_source_id`) REFERENCES `music_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "music_source_availability_status_check" CHECK("music_source_availability"."status" IN ('available', 'unavailable', 'unknown')),
	CONSTRAINT "music_source_availability_reason_check" CHECK("music_source_availability"."reason" IS NULL OR "music_source_availability"."reason" IN ('membership_required', 'purchase_required', 'trial_only', 'region_restricted', 'removed_or_unlicensed', 'authentication_required', 'risk_control', 'rate_limited', 'provider_unavailable', 'provider_error', 'malformed_response'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_source_availability_source_item_idx` ON `music_source_availability` (`music_source_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `music_source_availability_item_idx` ON `music_source_availability` (`item_id`);--> statement-breakpoint
CREATE TABLE `song_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`recording_key` text,
	`album_key` text,
	`checked_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`item_id`) REFERENCES `jf_media_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `song_matches_item_live_idx` ON `song_matches` (`item_id`) WHERE "song_matches"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `song_matches_not_found_idx` ON `song_matches` (`checked_at`) WHERE "song_matches"."recording_key" IS NULL AND "song_matches"."deleted_at" IS NULL;