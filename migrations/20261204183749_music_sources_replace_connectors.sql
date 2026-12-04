PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_music_download_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`key_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`music_source_id` text,
	`track_id` text NOT NULL,
	`downloader_id` text NOT NULL,
	`quality` text NOT NULL,
	`resource_encrypted` text,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`music_source_id`) REFERENCES `music_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `music_tracks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`downloader_id`) REFERENCES `downloaders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_music_download_keys`("id", "key_hash", "user_id", "music_source_id", "track_id", "downloader_id", "quality", "resource_encrypted", "expires_at", "revoked_at", "created_at") SELECT "id", "key_hash", "user_id", "music_source_id", "track_id", "downloader_id", "quality", "resource_encrypted", "expires_at", "revoked_at", "created_at" FROM `music_download_keys`;--> statement-breakpoint
DROP TABLE `music_download_keys`;--> statement-breakpoint
ALTER TABLE `__new_music_download_keys` RENAME TO `music_download_keys`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `music_download_keys_key_hash_idx` ON `music_download_keys` (`key_hash`);--> statement-breakpoint
CREATE TABLE `__new_music_track_availability` (
	`music_source_id` text NOT NULL,
	`track_id` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`provider_code` text,
	`provider_details_json` text DEFAULT '{}' NOT NULL,
	`checked_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`music_source_id`) REFERENCES `music_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `music_tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_music_track_availability`("music_source_id", "track_id", "status", "reason", "provider_code", "provider_details_json", "checked_at", "updated_at") SELECT "music_source_id", "track_id", "status", "reason", "provider_code", "provider_details_json", "checked_at", "updated_at" FROM `music_track_availability`;--> statement-breakpoint
DROP TABLE `music_track_availability`;--> statement-breakpoint
ALTER TABLE `__new_music_track_availability` RENAME TO `music_track_availability`;--> statement-breakpoint
CREATE UNIQUE INDEX `music_track_availability_source_track_idx` ON `music_track_availability` (`music_source_id`,`track_id`);--> statement-breakpoint
CREATE TABLE `__new_connector_login_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`purpose` text DEFAULT 'connector' NOT NULL,
	`method` text NOT NULL,
	`state_encrypted` text,
	`challenge_json` text,
	`response_hash` text,
	`response_submitted_at` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "connector_login_attempts_purpose_check" CHECK("__new_connector_login_attempts"."purpose" IN ('connector', 'music_source'))
);
--> statement-breakpoint
INSERT INTO `__new_connector_login_attempts`("id", "user_id", "kind", "purpose", "method", "state_encrypted", "challenge_json", "response_hash", "response_submitted_at", "status", "expires_at", "created_at", "updated_at") SELECT "id", "user_id", "kind", "purpose", "method", "state_encrypted", "challenge_json", "response_hash", "response_submitted_at", "status", "expires_at", "created_at", "updated_at" FROM `connector_login_attempts`;--> statement-breakpoint
DROP TABLE `connector_login_attempts`;--> statement-breakpoint
ALTER TABLE `__new_connector_login_attempts` RENAME TO `connector_login_attempts`;