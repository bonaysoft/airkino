DROP TABLE `novel_watches`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_metadata_addons` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`api_key` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "metadata_addons_id_check" CHECK("__new_metadata_addons"."id" IN ('omdb', 'fanart', 'mdblist', 'bangumi', 'deezer', 'applemusic', 'kworb', 'listenbrainz', 'wikipedia', 'tvmaze', 'anizip', 'doubanbook', 'googlebooks'))
);
--> statement-breakpoint
INSERT INTO `__new_metadata_addons`("id", "enabled", "api_key", "updated_at") SELECT "id", "enabled", "api_key", "updated_at" FROM `metadata_addons`;--> statement-breakpoint
DROP TABLE `metadata_addons`;--> statement-breakpoint
ALTER TABLE `__new_metadata_addons` RENAME TO `metadata_addons`;--> statement-breakpoint
PRAGMA foreign_keys=ON;