-- Remove the untouched disabled placeholder. Keep any configuration the administrator used or changed.
DELETE FROM `indexers`
WHERE `id` = 'builtin-knaben'
  AND `kind` = 'knaben'
  AND `description` = 'Built-in Knaben public torrent search'
  AND `endpoint` = 'https://api.knaben.org/v1'
  AND `credentials_json` = '{}'
  AND `options_json` = '{}'
  AND `enabled` = 0
  AND `health_status` = 'unknown'
  AND `health_message` IS NULL
  AND `health_checked_at` IS NULL
  AND `created_at` = `updated_at`
  AND NOT EXISTS (SELECT 1 FROM `indexer_preferences` WHERE `indexer_id` = 'builtin-knaben');
--> statement-breakpoint
UPDATE `indexers`
SET `description` = 'Knaben public torrent search'
WHERE `id` = 'builtin-knaben'
  AND `description` = 'Built-in Knaben public torrent search';
--> statement-breakpoint
-- D1 can enforce cascading deletes during the table rebuild even with foreign_keys disabled.
CREATE TABLE `__indexer_preferences_backup` AS SELECT * FROM `indexer_preferences`;--> statement-breakpoint
CREATE TABLE `__indexer_checks_backup` AS SELECT * FROM `indexer_checks`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_indexers` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "indexers_kind_check" CHECK("__new_indexers"."kind" IN ('prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease'))
);
--> statement-breakpoint
INSERT INTO `__new_indexers`("id", "description", "kind", "endpoint", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at") SELECT "id", "description", "kind", "endpoint", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at" FROM `indexers`;--> statement-breakpoint
DROP TABLE `indexers`;--> statement-breakpoint
ALTER TABLE `__new_indexers` RENAME TO `indexers`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
INSERT OR IGNORE INTO `indexer_preferences` SELECT * FROM `__indexer_preferences_backup`;--> statement-breakpoint
INSERT OR IGNORE INTO `indexer_checks` SELECT * FROM `__indexer_checks_backup`;--> statement-breakpoint
DROP TABLE `__indexer_preferences_backup`;--> statement-breakpoint
DROP TABLE `__indexer_checks_backup`;
